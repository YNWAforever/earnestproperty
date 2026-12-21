import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { followUpPresetOptions, parseHkDateTimeLocalValue } from "@/lib/admin/follow-up-time";

export function FollowUpSchedulePicker({
  busy,
  busyLabel,
  onSchedule,
  onCancel,
}: {
  busy: boolean;
  busyLabel?: string;
  onSchedule: (due: Date) => void | Promise<void>;
  onCancel: () => void;
}) {
  const [now] = useState(() => new Date());
  const [customDue, setCustomDue] = useState("");
  const [error, setError] = useState("");
  const presets = followUpPresetOptions(now);

  function submitCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const due = parseHkDateTimeLocalValue(customDue);
    if (!due || due.getTime() <= Date.now()) {
      setError("請選擇將來嘅跟進日期及時間。");
      return;
    }
    setError("");
    void onSchedule(due);
  }

  return (
    <div className="mt-3 rounded-md border bg-muted/30 p-3">
      {presets.length ? (
        <div className="flex flex-wrap gap-2">
          {presets.map((preset) => (
            <Button
              key={preset.key}
              type="button"
              variant="outline"
              className="h-11"
              disabled={busy}
              onClick={() => {
                setError("");
                void onSchedule(preset.due);
              }}
            >
              {preset.label}
            </Button>
          ))}
        </div>
      ) : null}
      <form
        noValidate
        className={presets.length ? "mt-3" : undefined}
        onSubmit={submitCustom}
        onChange={() => {
          if (error) setError("");
        }}
      >
        <label className="block text-sm font-medium">
          跟進日期及時間
          <Input
            type="datetime-local"
            value={customDue}
            disabled={busy}
            className="mt-1 h-11"
            onChange={(event) => setCustomDue(event.currentTarget.value)}
          />
        </label>
        <p className="mt-1 text-xs text-muted-foreground">香港時間</p>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <div className="mt-2 flex flex-wrap gap-2">
          <Button type="submit" className="h-11" disabled={busy}>
            {busy ? (busyLabel ?? "儲存中…") : "儲存跟進"}
          </Button>
          <Button
            type="button"
            variant="outline"
            className="h-11"
            disabled={busy}
            onClick={onCancel}
          >
            返回
          </Button>
        </div>
      </form>
    </div>
  );
}
