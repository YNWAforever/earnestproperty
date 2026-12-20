import { useEffect, useId, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  BarChart3,
  BookOpen,
  Building2,
  ChevronDown,
  ContactRound,
  Landmark,
  MessageCircle,
  Receipt,
  Send,
  ServerCog,
  Share2,
  UserRoundCog,
  Users,
  UsersRound,
} from "lucide-react";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { ADMIN_NAV_GROUPS, type AdminNavItem } from "./admin-navigation";
import { visibleNavEntries } from "./admin-nav-roles";
import { attentionBadge, badgeText } from "./admin-attention";
import type { AdminAttentionCounts, StaffAccessRole } from "@/lib/neon/admin-data.types";

const icons = {
  overview: BarChart3,
  content: BookOpen,
  property: Building2,
  leads: ContactRound,
  estate: Landmark,
  chat: MessageCircle,
  transaction: Receipt,
  campaign: Send,
  operations: ServerCog,
  agent: UserRoundCog,
  team: Users,
  segments: UsersRound,
  share: Share2,
};

const GROUP_PREFS_KEY = "earnest:admin-nav-open-groups";

function matchesPath(item: AdminNavItem, pathname: string) {
  return pathname === item.to || (!item.activeExact && pathname.startsWith(`${item.to}/`));
}

function readGroupPreferences(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(GROUP_PREFS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const known = new Set<string>(
      ADMIN_NAV_GROUPS.filter((group) => group.collapsible).map((group) => group.id),
    );
    return Object.fromEntries(
      Object.entries(parsed).filter(([id, value]) => known.has(id) && typeof value === "boolean"),
    );
  } catch {
    return {};
  }
}

function writeGroupPreferences(openGroups: Record<string, boolean>) {
  try {
    const safe = Object.fromEntries(
      ADMIN_NAV_GROUPS.filter((group) => group.collapsible).map((group) => [
        group.id,
        openGroups[group.id] === true,
      ]),
    );
    localStorage.setItem(GROUP_PREFS_KEY, JSON.stringify(safe));
  } catch {
    // Storage is optional; expansion remains usable for this mounted page.
  }
}

function revealActiveLink(nav: HTMLElement | null) {
  const link = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
  if (!link) return;
  let scroller = link.parentElement;
  while (scroller) {
    const overflowY = getComputedStyle(scroller).overflowY;
    if (overflowY === "auto" || overflowY === "scroll") break;
    scroller = scroller.parentElement;
  }
  if (!scroller) return;
  const box = scroller.getBoundingClientRect();
  const target = link.getBoundingClientRect();
  const inset = 4;
  if (target.top < box.top + inset) {
    scroller.scrollTop -= box.top + inset - target.top;
  } else if (target.bottom > box.bottom - inset) {
    scroller.scrollTop += target.bottom - (box.bottom - inset);
  }
}

export function AdminNavigation({
  roles,
  attention,
  collapsed = false,
  onNavigate,
}: {
  roles: readonly StaffAccessRole[] | null;
  attention: AdminAttentionCounts | null;
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const navId = useId();
  const navRef = useRef<HTMLElement>(null);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const [autoOpenActive, setAutoOpenActive] = useState(true);
  const visible = new Set(visibleNavEntries(roles).map((entry) => entry.to));
  const groups = ADMIN_NAV_GROUPS.map((group) => ({
    group,
    items: group.items.filter((item) => visible.has(item.to)),
  })).filter(({ items }) => items.length > 0);
  const activeGroupId =
    groups.find(({ items }) => items.some((item) => matchesPath(item, pathname)))?.group.id ?? null;
  const onlyGroup = groups.length === 1;

  useEffect(() => {
    setOpenGroups(readGroupPreferences());
  }, []);

  useEffect(() => {
    setAutoOpenActive(true);
    const frame = requestAnimationFrame(() => revealActiveLink(navRef.current));
    return () => cancelAnimationFrame(frame);
  }, [activeGroupId, pathname, collapsed]);

  function toggleGroup(groupId: string, expanded: boolean) {
    if (groupId === activeGroupId) setAutoOpenActive(!expanded);
    const next = { ...openGroups, [groupId]: !expanded };
    setOpenGroups(next);
    writeGroupPreferences(next);
  }

  return (
    <TooltipProvider delayDuration={150}>
      <nav ref={navRef} aria-label="後台選單" className="grid gap-4">
        {groups.map(({ group, items }) => {
          const itemsId = `${navId}-${group.id}`;
          const canToggle = group.collapsible && !collapsed && !onlyGroup;
          const expanded =
            !canToggle ||
            openGroups[group.id] === true ||
            (autoOpenActive && group.id === activeGroupId);
          return (
            <div key={group.id} className="grid min-w-0 gap-1">
              {canToggle ? (
                <button
                  type="button"
                  data-admin-nav-group-label
                  data-admin-nav-group-toggle={group.id}
                  aria-expanded={expanded}
                  aria-controls={itemsId}
                  onClick={() => toggleGroup(group.id, expanded)}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-3 py-2 text-left text-xs font-semibold text-muted-foreground transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                >
                  <span>{group.label}</span>
                  <ChevronDown
                    aria-hidden="true"
                    className={`h-4 w-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
                  />
                </button>
              ) : (
                <p
                  data-admin-nav-group-label
                  className={
                    collapsed ? "sr-only" : "px-3 text-xs font-semibold text-muted-foreground"
                  }
                >
                  {group.label}
                </p>
              )}
              <div
                id={itemsId}
                hidden={!expanded}
                className={expanded ? "grid min-w-0 gap-1" : "hidden"}
              >
                {items.map((item) => {
                  const Icon = icons[item.icon];
                  const kind = "attention" in item ? item.attention : null;
                  const badge = kind ? attentionBadge(kind, attention) : null;
                  const descriptionId = kind && badge ? `${navId}-${kind}` : undefined;
                  const link = (
                    <Link
                      to={item.to}
                      activeOptions={{
                        exact: item.activeExact,
                        includeSearch: false,
                        explicitUndefined: true,
                      }}
                      aria-label={item.label}
                      aria-describedby={descriptionId}
                      className={`relative flex min-h-11 min-w-0 items-center gap-2 rounded-md border-l-2 text-sm transition hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${collapsed ? "justify-center px-1" : "px-3 py-2"}`}
                      activeProps={{
                        className: "border-primary bg-primary/10 font-semibold text-foreground",
                        "aria-current": "page",
                      }}
                      inactiveProps={{
                        className: "border-transparent font-medium text-muted-foreground",
                      }}
                      onClick={onNavigate}
                    >
                      <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span className={collapsed ? "sr-only" : "min-w-0 break-words"}>
                        {item.label}
                      </span>
                      {kind && badge ? (
                        <>
                          <span
                            aria-hidden="true"
                            data-attention-badge={kind}
                            title={badge.description}
                            className={`min-w-5 rounded-full bg-warning-strong px-1 text-center text-xs font-semibold leading-5 text-warning-foreground ${collapsed ? "absolute -right-1 -top-1" : "ml-auto shrink-0"}`}
                          >
                            {badgeText(badge.count)}
                          </span>
                          <span id={descriptionId} hidden>
                            {badge.description}
                          </span>
                        </>
                      ) : null}
                    </Link>
                  );
                  return collapsed ? (
                    <Tooltip key={item.to}>
                      <TooltipTrigger asChild>{link}</TooltipTrigger>
                      <TooltipContent side="right">
                        {item.label}
                        {badge ? ` · ${badge.description}` : ""}
                      </TooltipContent>
                    </Tooltip>
                  ) : (
                    <div key={item.to}>{link}</div>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
    </TooltipProvider>
  );
}
