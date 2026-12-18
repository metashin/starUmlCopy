/** Menu bar and context menus (docs/05 section 2). Items come from the command table. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { COMMANDS, type AppContext, type Command, type MenuId } from "../editor/commands.ts";
import { pick, t } from "../editor/i18n.ts";

export interface MenuItem {
  label: string;
  run?: () => void;
  disabled?: boolean;
  checked?: boolean;
  shortcut?: string;
  separator?: boolean;
  submenu?: MenuItem[];
}

export const SEPARATOR: MenuItem = { label: "", separator: true };

export function commandItem(ctx: AppContext, command: Command, shortcut?: string): MenuItem {
  return {
    label: pick(...command.label),
    run: () => command.run(ctx),
    disabled: command.enabled ? !command.enabled(ctx) : false,
    ...(shortcut ? { shortcut } : {}),
  };
}

function MenuList({ items, onClose, style }: { items: MenuItem[]; onClose(): void; style?: React.CSSProperties }) {
  const [open, setOpen] = useState<number | undefined>();
  return (
    <ul className="fm-menu" role="menu" style={style}>
      {items.map((item, i) =>
        item.separator ? (
          <li key={i} className="fm-menu-sep" role="separator" />
        ) : (
          <li
            key={i}
            role="menuitem"
            aria-disabled={item.disabled || undefined}
            className={item.disabled ? "fm-disabled" : undefined}
            onMouseEnter={() => setOpen(item.submenu ? i : undefined)}
            onClick={(e) => {
              e.stopPropagation();
              if (item.disabled || item.submenu) return;
              onClose();
              item.run?.();
            }}
          >
            <span className="fm-menu-check">{item.checked ? "✓" : ""}</span>
            <span className="fm-menu-label">{item.label}</span>
            <span className="fm-menu-shortcut">{item.submenu ? "▸" : (item.shortcut ?? "")}</span>
            {item.submenu && open === i && <MenuList items={item.submenu} onClose={onClose} style={{ left: "100%", top: -4 }} />}
          </li>
        ),
      )}
    </ul>
  );
}

/** A menu at a screen position; closes on outside click or Escape. */
export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: MenuItem[]; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.max(0, Math.min(x, window.innerWidth - r.width - 4)), y: Math.max(0, Math.min(y, window.innerHeight - r.height - 4)) });
  }, [x, y]);
  useOutside(ref, onClose);
  return (
    <div ref={ref} className="fm-context" style={{ left: pos.x, top: pos.y }} onContextMenu={(e) => e.preventDefault()}>
      <MenuList items={items} onClose={onClose} />
    </div>
  );
}

function useOutside(ref: React.RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("pointerdown", down, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", down, true);
      window.removeEventListener("keydown", key, true);
    };
  }, [ref, onClose]);
}

const MENUS: MenuId[] = ["file", "edit", "view", "model", "arrange", "help"];

/** Items of a top-level menu, with check marks for toggles. */
function menuItems(ctx: AppContext, menu: MenuId, shortcutOf: (id: string) => string | undefined, checks: Record<string, boolean>, extra: Partial<Record<MenuId, MenuItem[]>>): MenuItem[] {
  const items: MenuItem[] = [];
  for (const command of COMMANDS.filter((c) => c.menu === menu)) {
    if (command.group && items.length) items.push(SEPARATOR);
    const item = commandItem(ctx, command, shortcutOf(command.id));
    if (command.id in checks) item.checked = checks[command.id]!;
    items.push(item);
  }
  const more = extra[menu];
  if (more?.length) items.push(SEPARATOR, ...more);
  return items;
}

export function MenuBar({ ctx, shortcutOf, checks, extra }: { ctx: AppContext; shortcutOf(id: string): string | undefined; checks: Record<string, boolean>; extra: Partial<Record<MenuId, MenuItem[]>> }) {
  const [open, setOpen] = useState<MenuId | undefined>();
  const ref = useRef<HTMLDivElement>(null);
  useOutside(ref, () => setOpen(undefined));
  return (
    <nav className="fm-menubar" ref={ref} role="menubar">
      {MENUS.map((menu) => (
        <div key={menu} className="fm-menubar-item">
          <button
            className="fm-button"
            aria-expanded={open === menu}
            onClick={() => setOpen(open === menu ? undefined : menu)}
            onMouseEnter={() => open !== undefined && setOpen(menu)}
          >
            {t(menu)}
          </button>
          {open === menu && <MenuList items={menuItems(ctx, menu, shortcutOf, checks, extra)} onClose={() => setOpen(undefined)} />}
        </div>
      ))}
    </nav>
  );
}
