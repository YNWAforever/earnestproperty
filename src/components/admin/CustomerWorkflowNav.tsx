import { Link } from "@tanstack/react-router";
import { ADMIN_TERMS } from "@/lib/admin/glossary";

type CustomerWorkflow = "leads" | "command-center" | "share-results" | "whatsapp";

const BASE_LINK =
  "inline-flex min-h-11 items-center justify-center rounded-md border px-3 py-2 text-sm font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

export function CustomerWorkflowNav({
  current,
  showCommandCenter,
}: {
  current: CustomerWorkflow;
  showCommandCenter: boolean;
}) {
  const items = [
    { key: "leads", to: "/admin/leads", label: "查詢名單" },
    ...(showCommandCenter
      ? [
          { key: "command-center", to: "/admin/leads/command-center", label: "主管優先跟進" },
          {
            key: "share-results",
            to: "/admin/leads/share-results",
            label: ADMIN_TERMS.shareResults,
          },
        ]
      : []),
    { key: "whatsapp", to: "/admin/whatsapp", label: "WhatsApp 對話" },
  ] as const;
  return (
    <nav
      aria-label="客戶工作入口"
      className={`mb-4 min-w-0 flex-wrap gap-1 rounded-lg border bg-muted/40 p-1 ${
        showCommandCenter ? "grid grid-cols-2 sm:flex" : "flex"
      }`}
    >
      {items.map((item) => {
        const active = item.key === current;
        return (
          <Link
            key={item.key}
            to={item.to}
            aria-current={active ? "page" : undefined}
            activeOptions={{ exact: true, includeSearch: false, explicitUndefined: true }}
            className={`${BASE_LINK} ${
              active
                ? "border-primary bg-primary/10 text-foreground"
                : "border-transparent text-muted-foreground hover:bg-background hover:text-foreground"
            }`}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}
