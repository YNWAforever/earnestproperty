import { useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { searchPrivateListingOptions } from "@/lib/neon/admin-data";
import type { PrivateListingOption } from "@/lib/neon/admin-write-schemas";

export function PrivateListingLookup({
  query,
  selected,
  disabled,
  isCurrent,
  onQueryChange,
  onSelect,
}: {
  query: string;
  selected: PrivateListingOption | null;
  disabled: boolean;
  isCurrent: () => boolean;
  onQueryChange: (value: string) => void;
  onSelect: (option: PrivateListingOption) => void;
}) {
  const id = useId();
  const listId = `${id}-options`;
  const [options, setOptions] = useState<PrivateListingOption[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (selected) {
      setOptions([]);
      setOpen(false);
      setLoading(false);
      setError("");
      return;
    }
    const term = query.trim();
    if (!term) {
      setOptions([]);
      setOpen(false);
      setLoading(false);
      setError("");
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError("");
    const timer = window.setTimeout(async () => {
      try {
        const found = await searchPrivateListingOptions(
          { data: { query: term } },
          () => !cancelled && mounted.current && isCurrent(),
        );
        if (cancelled) return;
        setOptions(found);
        setActive(-1);
        setOpen(true);
      } catch {
        if (cancelled) return;
        setOptions([]);
        setOpen(false);
        setError("未能搜尋樓盤，請直接輸入公開編號。");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, selected, isCurrent]);

  function choose(option: PrivateListingOption) {
    setOpen(false);
    setActive(-1);
    onSelect(option);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (selected || !options.length) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      setActive((current) => {
        const delta = event.key === "ArrowDown" ? 1 : -1;
        return (current + delta + options.length) % options.length;
      });
    } else if (event.key === "Enter" && open && active >= 0) {
      event.preventDefault();
      choose(options[active]);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      setActive(-1);
    }
  }

  const showList = open && !selected && !loading && options.length > 0;
  const showEmpty =
    !selected && !loading && !error && open && query.trim() !== "" && options.length === 0;
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block text-sm font-medium">
        樓盤（選填）
      </label>
      <Input
        id={id}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={listId}
        aria-activedescendant={showList && active >= 0 ? `${id}-option-${active}` : undefined}
        autoComplete="off"
        name="listingNo"
        value={query}
        disabled={disabled}
        className="mt-1 h-11"
        maxLength={40}
        placeholder="搜尋屋苑、樓盤名或公開編號"
        onChange={(event) => {
          onQueryChange(event.currentTarget.value);
          setOpen(true);
        }}
        onFocus={() => {
          if (!selected && query.trim()) setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={onKeyDown}
      />
      {selected ? (
        <p role="status" className="mt-1 text-xs font-normal text-muted-foreground">
          {selected.title} · {selected.dealType === "rent" ? "租盤" : "售盤"}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {showEmpty ? (
        <p role="status" className="mt-1 text-xs font-normal text-muted-foreground">
          找不到相符的公開樓盤，可留空或直接輸入公開編號。
        </p>
      ) : null}
      {showList ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="相符樓盤"
          className="mt-1 max-h-56 overflow-y-auto rounded-md border bg-popover p-1 shadow-md"
        >
          {options.map((option, index) => (
            <li
              key={`${option.publicListingNo}-${option.dealType}`}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={index === active}
              className={`min-h-11 cursor-pointer rounded-sm px-2 py-2 text-left text-sm font-normal focus-visible:outline-none ${
                index === active ? "bg-muted" : "hover:bg-muted/60"
              }`}
              onMouseDown={(event) => {
                event.preventDefault();
                choose(option);
              }}
              onMouseEnter={() => setActive(index)}
            >
              <span className="block break-words">
                {option.publicListingNo} · {option.title}
              </span>
              <span className="mt-0.5 block text-xs text-muted-foreground">
                {option.estateName && !option.title.includes(option.estateName)
                  ? `${option.estateName} · `
                  : ""}
                {option.dealType === "rent" ? "租盤" : "售盤"}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
