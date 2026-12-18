import json

import pytest

from freemodeler import mdj
from freemodeler.model.core import Element, ModelError, Ref

# A document in .mdj layout, including element types and properties that
# FreeModeler does not understand: they must survive a load/save cycle.
SAMPLE = {
    "_type": "Project",
    "_id": "P1",
    "name": "Sample",
    "ownedElements": [
        {
            "_type": "UMLModel",
            "_id": "M1",
            "_parent": {"$ref": "P1"},
            "name": "Model",
            "ownedElements": [
                {
                    "_type": "UMLClass",
                    "_id": "C1",
                    "_parent": {"$ref": "M1"},
                    "name": "Order",
                    "someFutureProperty": {"nested": [1, 2, {"x": True}]},
                    "attributes": [
                        {
                            "_type": "UMLAttribute",
                            "_id": "A1",
                            "_parent": {"$ref": "C1"},
                            "name": "customer",
                            "type": {"$ref": "C2"},
                        }
                    ],
                },
                {"_type": "UMLClass", "_id": "C2", "_parent": {"$ref": "M1"}, "name": "Customer"},
                {"_type": "SomethingUnknown", "_id": "U1", "_parent": {"$ref": "M1"}, "name": "한글 이름", "value": 1.5},
            ],
        }
    ],
}


def sample_text() -> str:
    return json.dumps(SAMPLE, indent="\t", ensure_ascii=False)


def test_round_trip_is_identical():
    text = sample_text()
    assert mdj.dumps(mdj.loads(text)) == text


def test_references_and_parents_are_resolved():
    project = mdj.loads(sample_text())
    attr = project.get("A1")
    assert attr.parent is project.get("C1")
    assert isinstance(attr.get("type"), Ref)
    assert project.deref(attr.get("type")).name == "Customer"


def test_unknown_types_are_preserved():
    project = mdj.loads(sample_text())
    unknown = project.get("U1")
    assert unknown.type == "SomethingUnknown"
    assert unknown.name == "한글 이름"
    assert project.get("C1").get("someFutureProperty") == {"nested": [1, 2, {"x": True}]}


def test_parent_is_rewritten_from_nesting(tmp_path):
    project = mdj.loads(sample_text())
    moved = project.get("C2")
    project.get("M1").remove_child(moved)
    project.root.append("ownedElements", moved)
    path = tmp_path / "out.mdj"
    mdj.save(project, path)
    data = json.loads(path.read_text(encoding="utf-8"))
    assert data["ownedElements"][1]["_parent"] == {"$ref": "P1"}


def test_load_errors_are_model_errors():
    with pytest.raises(ModelError):
        mdj.loads("{not json")
    with pytest.raises(ModelError):
        mdj.loads("[1, 2]")


def test_new_ids_are_unique():
    ids = {Element("X").id for _ in range(1000)}
    assert len(ids) == 1000
