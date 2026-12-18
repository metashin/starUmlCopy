import { describe, expect, it } from "vitest";
import {
  DIAGRAM_KIND_IDS,
  DIAGRAM_KINDS,
  TOOLS,
  diagrams,
  elements,
  exportMdj,
  importMdj,
  ModelError,
  readProject,
  writeProject,
  type DiagramKind,
  type Repository,
} from "../src/index.ts";
import { newProject } from "./helpers.ts";

/** Tools that need a figure under the point, and the tool making that figure. */
const NEEDS_CONTAINER: Record<string, string> = { Port: "Class", Part: "Class", CollaborationUse: "Class", StateInvariant: "Lifeline", StateChange: "Lifeline" };

function placeAll(kind: DiagramKind) {
  const p = newProject();
  const diagram = p.commands.run("다이어그램", (r) => diagrams.createDiagram(r, p.model, kind));
  const made: Record<string, { shape: string; element?: string }> = {};
  let x = 100;
  for (const toolId of DIAGRAM_KINDS[kind].nodes) {
    const containerTool = NEEDS_CONTAINER[toolId];
    let container: string | undefined;
    if (containerTool && DIAGRAM_KINDS[kind].nodes.includes(containerTool)) {
      container = (made[containerTool] ??= p.commands.run("x", (r) => diagrams.createNode(r, diagram, containerTool, 400, 300))).shape;
    }
    if (containerTool && container === undefined) continue;
    const at = container !== undefined ? centre(p.repo, container) : [x, 100];
    made[toolId] = p.commands.run(toolId, (r) => diagrams.createNode(r, diagram, toolId, at[0]!, at[1]!, container));
    x += 200;
  }
  return { ...p, diagram, made };
}

function centre(repo: Repository, shape: string): [number, number] {
  return [repo.get<number>(shape, "x") + repo.get<number>(shape, "w") / 2 + 30, repo.get<number>(shape, "y") + repo.get<number>(shape, "h") / 2 + 20];
}

describe("diagram kinds", () => {
  it("has the 14 UML diagram kinds, each with tools that exist", () => {
    expect(DIAGRAM_KIND_IDS).toHaveLength(14);
    for (const kind of DIAGRAM_KIND_IDS) {
      for (const t of [...DIAGRAM_KINDS[kind].nodes, ...DIAGRAM_KINDS[kind].edges]) expect(TOOLS[t], `${kind}: ${t}`).toBeDefined();
    }
  });

  it.each(DIAGRAM_KIND_IDS.map((k) => [k]))("creates every element of a %s diagram, undoably", (kind) => {
    const { repo, commands, diagram, made } = placeAll(kind as DiagramKind);
    expect(repo.data(repo.owner(diagram)!).mc).toBe(
      { Activity: "Activity", StateMachine: "StateMachine", Interaction: "Interaction", namespace: "Model" }[DIAGRAM_KINDS[kind as DiagramKind].context],
    );
    const shapes = Object.values(made).map((m) => m.shape);
    expect(shapes.every((s) => repo.has(s) && repo.owner(s) === diagram)).toBe(true);
    for (const { element } of Object.values(made)) if (element !== undefined) expect(repo.has(element)).toBe(true);
    // Everything survives saving and reading the project.
    const back = readProject(writeProject(repo)).repository;
    expect(back.size).toBe(repo.size);
    while (commands.canUndo) commands.undo();
    expect(repo.has(diagram)).toBe(false);
  });

  it("puts elements into the container under them", () => {
    const usecase = placeAll("usecase");
    const subject = usecase.made.Subject!.element!;
    const inside = usecase.commands.run("x", (r) => diagrams.createNode(r, usecase.diagram, "UseCase", ...centre(r, usecase.made.Subject!.shape), usecase.made.Subject!.shape));
    expect(usecase.repo.get(inside.element!, "subject")).toEqual([subject]);
    expect(usecase.repo.name(subject)).toMatch(/^System/);

    const activity = placeAll("activity");
    const partition = activity.made.Partition!;
    const action = activity.commands.run("x", (r) => diagrams.createNode(r, activity.diagram, "Action", 120, 120, partition.shape));
    expect(activity.repo.get(action.element!, "inPartition")).toEqual([partition.element]);

    const states = placeAll("stateMachine");
    const outer = states.made.State!;
    const nested = states.commands.run("x", (r) => diagrams.createNode(r, states.diagram, "State", 0, 0, outer.shape));
    const region = states.repo.owner(nested.element!)!;
    expect(states.repo.data(region).mc).toBe("Region");
    expect(states.repo.owner(region)).toBe(outer.element);

    const deployment = placeAll("deployment");
    const node = deployment.made.Node!;
    const artifact = deployment.commands.run("x", (r) => diagrams.createNode(r, deployment.diagram, "Artifact", 0, 0, node.shape));
    expect(deployment.repo.children(node.element!, "deployment").map((d) => deployment.repo.get(d, "supplier"))).toEqual([artifact.element]);
  });

  it("snaps ports to the border of their classifier", () => {
    const { repo, commands, diagram, made } = placeAll("compositeStructure");
    const cls = made.Class!.shape;
    const port = commands.run("x", (r) => diagrams.createNode(r, diagram, "Port", repo.get<number>(cls, "x") + 5, repo.get<number>(cls, "y") + 30, cls)).shape;
    expect(repo.get<number>(port, "x") + 8).toBe(repo.get<number>(cls, "x"));
    commands.run("x", (r) => {
      r.set(port, "x", 900);
      diagrams.afterMove(r, diagram, [port]);
    });
    expect(repo.get<number>(port, "x") + 8).toBe(repo.get<number>(cls, "x") + repo.get<number>(cls, "w"));
  });

  it("moves timing state changes to a time and a state", () => {
    const { repo, commands, diagram, made } = placeAll("timing");
    const change = made.StateChange!;
    commands.run("x", (r) => {
      const timeline = made.Lifeline!.shape;
      const [, y] = diagrams.timelinePosition(r, timeline, 0, "active");
      r.set(change.shape, "x", r.get<number>(timeline, "x") + diagrams.TIMELINE.labelWidth + 250 - 5);
      r.set(change.shape, "y", y - 5);
      diagrams.afterMove(r, diagram, [change.shape]);
    });
    expect(repo.get(change.element!, "time")).toBe(250);
    expect(repo.get(change.element!, "invariant")).toBe("active");
  });

  it("refuses tools of other diagram kinds", () => {
    const { commands, diagram } = placeAll("class");
    expect(() => commands.run("x", (r) => diagrams.createNode(r, diagram, "State", 0, 0))).toThrow(/만들 수 없습니다/);
    expect(() => commands.run("x", (r) => diagrams.createNode(r, diagram, "Association", 0, 0))).toThrow(ModelError);
  });
});

describe("relationships of all diagram kinds", () => {
  function connectAll(kind: DiagramKind, pairs: Array<[string, string, string]>) {
    const p = placeAll(kind);
    const results: Record<string, string | undefined> = {};
    for (const [toolId, from, to] of pairs) {
      const r = p.commands.run(toolId, (repo) => diagrams.connectByTool(repo, p.diagram, toolId, p.made[from]!.shape, p.made[to]!.shape));
      expect(p.repo.get(r.edge, "source")).toBeDefined();
      results[toolId] = r.relationship;
    }
    return { ...p, results };
  }

  it("use cases: actor associations", () => {
    const { repo, results, made } = connectAll("usecase", [["Association", "Actor", "UseCase"]]);
    expect(diagrams.relationshipEnds(repo, results.Association!)).toEqual([made.Actor!.element, made.UseCase!.element]);
  });

  it("include and extend need two use cases and no cycles of includes", () => {
    const p = newProject();
    const diagram = p.commands.run("x", (r) => diagrams.createDiagram(r, p.model, "usecase"));
    const [a, b] = p.commands.run("x", (r) => [diagrams.createNode(r, diagram, "UseCase", 0, 0), diagrams.createNode(r, diagram, "UseCase", 300, 0)]);
    const inc = p.commands.run("x", (r) => diagrams.connectByTool(r, diagram, "Include", a!.shape, b!.shape));
    expect(p.repo.owner(inc.relationship!)).toBe(a!.element);
    p.commands.run("x", (r) => diagrams.connectByTool(r, diagram, "Extend", b!.shape, a!.shape));
    expect(() => p.commands.run("x", (r) => diagrams.connectByTool(r, diagram, "Include", a!.shape, b!.shape))).toThrow(/이미/);
  });

  it("activities: flows follow the node rules", () => {
    const { repo, results, made, commands, diagram } = connectAll("activity", [
      ["ControlFlow", "InitialNode", "Action"],
      ["ObjectFlow", "Action", "ObjectNode"],
    ]);
    expect(repo.owner(results.ControlFlow!)).toBe(repo.owner(diagram));
    expect(() => commands.run("x", (r) => diagrams.connectByTool(r, diagram, "ControlFlow", made.Action!.shape, made.InitialNode!.shape))).toThrow(/시작 노드/);
    expect(() => commands.run("x", (r) => diagrams.connectByTool(r, diagram, "ControlFlow", made.ActivityFinalNode!.shape, made.Action!.shape))).toThrow(/종료 노드/);
  });

  it("state machines: transitions with trigger [guard] / effect", () => {
    const { repo, results, made, commands, diagram } = connectAll("stateMachine", [
      ["Transition", "Initial", "State"],
    ]);
    const t = commands.run("x", (r) => diagrams.connectByTool(r, diagram, "Transition", made.State!.shape, made.FinalState!.shape)).relationship!;
    commands.run("x", (r) => elements.setTransitionText(r, t, "done [ok] / close()"));
    expect([repo.get(t, "trigger"), repo.get(t, "guard"), repo.get(t, "effect")]).toEqual(["done", "ok", "close()"]);
    expect(elements.transitionText(repo, t)).toBe("done [ok] / close()");
    expect(repo.data(repo.owner(results.Transition!)!).mc).toBe("Region");
    expect(() => commands.run("x", (r) => diagrams.connectByTool(r, diagram, "Transition", made.FinalState!.shape, made.State!.shape))).toThrow(/종료 상태/);
  });

  it("deployments are drawn from the artifact to the node either way round", () => {
    const { repo, made, commands, diagram } = connectAll("deployment", [["CommunicationPath", "Node", "Device"]]);
    const { edge, relationship } = commands.run("x", (r) => diagrams.connectByTool(r, diagram, "Deployment", made.Node!.shape, made.Artifact!.shape));
    expect(repo.get(relationship!, "client")).toBe(made.Node!.element);
    expect(repo.get(edge, "source")).toBe(made.Artifact!.shape);
    expect(repo.data([...repo.ofKind("CommunicationPath")][0]!).mc).toBe("CommunicationPath");
  });

  it("components: provided and required interfaces, connectors between ports", () => {
    const p = placeAll("component");
    const second = p.commands.run("x", (r) => diagrams.createNode(r, p.diagram, "Component", 800, 400));
    const port2 = p.commands.run("x", (r) => diagrams.createNode(r, p.diagram, "Port", 800, 400, second.shape));
    p.commands.run("x", (r) => {
      diagrams.connectByTool(r, p.diagram, "InterfaceRealization", p.made.Component!.shape, p.made.Interface!.shape);
      diagrams.connectByTool(r, p.diagram, "Usage", second.shape, p.made.Interface!.shape);
    });
    const { relationship } = p.commands.run("x", (r) => diagrams.connectByTool(r, p.diagram, "Connector", p.made.Port!.shape, port2.shape));
    expect(diagrams.relationshipEnds(p.repo, relationship!)).toEqual([p.made.Port!.element, port2.element]);
    // Deleting a port deletes its connector.
    p.commands.run("x", (r) => r.delete(port2.element!));
    expect(p.repo.has(relationship!)).toBe(false);
  });

  it("objects, profiles and packages", () => {
    const objects = placeAll("object");
    const other = objects.commands.run("x", (r) => diagrams.createNode(r, objects.diagram, "Instance", 600, 300));
    const link = objects.commands.run("x", (r) => diagrams.connectByTool(r, objects.diagram, "Link", objects.made.Instance!.shape, other.shape));
    expect(objects.repo.data(link.relationship!).mc).toBe("Link");

    const profile = connectAll("profile", [["Extension", "Metaclass", "Stereotype"]]);
    const ext = profile.results.Extension!;
    expect(profile.repo.get(ext, "stereotype")).toBe(profile.made.Stereotype!.element);
    const edge = diagrams.viewsOf(profile.repo, ext)[0]!;
    expect(profile.repo.get(edge, "source")).toBe(profile.made.Stereotype!.shape);

    const packages = placeAll("package");
    const second = packages.commands.run("x", (r) => diagrams.createNode(r, packages.diagram, "Package", 900, 500));
    const imp = packages.commands.run("x", (r) => diagrams.connectByTool(r, packages.diagram, "PackageImport", packages.made.Package!.shape, second.shape));
    expect(packages.repo.owner(imp.relationship!)).toBe(packages.made.Package!.element);
    packages.commands.run("x", (r) => diagrams.connectByTool(r, packages.diagram, "PackageMerge", packages.made.Package!.shape, second.shape));
  });

  it("communication diagrams share the interaction with sequence diagrams", () => {
    const p = placeAll("communication");
    const second = p.commands.run("x", (r) => diagrams.createNode(r, p.diagram, "Lifeline", 600, 300));
    const first = p.commands.run("x", (r) => diagrams.connectByTool(r, p.diagram, "ForwardMessage", p.made.Lifeline!.shape, second.shape));
    const again = p.commands.run("x", (r) => diagrams.connectByTool(r, p.diagram, "ForwardMessage", p.made.Lifeline!.shape, second.shape));
    expect(again.edge).toBe(first.edge); // one link line carries both messages
    const interaction = p.repo.owner(p.diagram)!;
    expect(p.repo.children(interaction, "message")).toEqual([first.relationship, again.relationship]);
    // A sequence diagram of the same interaction shows the same lifelines and messages.
    const seq = p.commands.run("x", (r) => diagrams.createDiagram(r, interaction, "sequence"));
    p.commands.run("x", (r) => {
      for (const l of r.children(interaction, "lifeline")) diagrams.showElement(r, seq, l, 0, 0);
    });
    expect(p.repo.owner(seq)).toBe(interaction);
  });

  it("note links record constrained elements", () => {
    const { repo, commands, diagram, made } = placeAll("class");
    commands.run("x", (r) => diagrams.connectByTool(r, diagram, "NoteLink", made.Constraint!.shape, made.Class!.shape));
    expect(repo.get(made.Constraint!.element!, "constrainedElement")).toEqual([made.Class!.element]);
    expect(() => commands.run("x", (r) => diagrams.connectByTool(r, diagram, "NoteLink", made.Class!.shape, made.Interface!.shape))).toThrow(/노트/);
  });

  it("reconnects line ends in the model", () => {
    const { repo, commands, diagram, made } = placeAll("class");
    const third = commands.run("x", (r) => diagrams.createNode(r, diagram, "Class", 900, 500));
    const g = commands.run("x", (r) => diagrams.connectByTool(r, diagram, "Generalization", made.Class!.shape, made.DataType!.shape));
    expect(() => commands.run("x", (r) => diagrams.reconnect(r, g.edge, "target", made.Interface!.shape))).toThrow(ModelError);
    commands.run("x", (r) => diagrams.reconnect(r, g.edge, "source", third.shape));
    expect(repo.get(g.relationship!, "specific")).toBe(third.element);
    expect(repo.owner(g.relationship!)).toBe(third.element);
    const a = commands.run("x", (r) => diagrams.connectByTool(r, diagram, "Association", made.Class!.shape, made.DataType!.shape));
    commands.run("x", (r) => diagrams.reconnect(r, a.edge, "target", third.shape));
    expect(diagrams.relationshipEnds(repo, a.relationship!)).toEqual([made.Class!.element, third.element]);
  });
});

describe(".mdj export of diagram kinds it cannot hold", () => {
  it("skips them with a warning and keeps the rest", () => {
    const { repo } = placeAll("activity");
    const { text, warnings } = exportMdj(repo);
    expect(warnings.join(" ")).toMatch(/Activity 1개/);
    expect(() => importMdj(text)).not.toThrow();
  });
});
