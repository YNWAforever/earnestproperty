import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  listAdminWhatsappChannels,
  updateAdminWhatsappChannel,
} from "@/lib/neon/whatsapp-channels";
import { staffActionErrorText } from "@/components/admin/admin-error-text";

type Channel = Awaited<ReturnType<typeof listAdminWhatsappChannels>>[number];
type ChannelPatch = {
  label?: string;
  waPhone?: string | null;
  enabled?: boolean;
  isLinkDefault?: boolean;
  serviceAutomation?: boolean;
};

/**
 * The channel registry: which phone cards take customer messages, which one the link wizard
 * preselects, and which ones run the service automation. The primary company channel is fixed.
 */
export function WhatsappChannelsSettings() {
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [draftPhone, setDraftPhone] = useState<Record<string, string>>({});

  function load() {
    setLoading(true);
    listAdminWhatsappChannels()
      .then((rows) => {
        if (!Array.isArray(rows)) throw new Error("CHANNEL_REGISTRY_UNEXPECTED_RESPONSE");
        setChannels(rows);
        setDraftPhone(Object.fromEntries(rows.map((row) => [row.channelId, row.waPhone ?? ""])));
      })
      .catch((cause) => setError(staffActionErrorText(cause, "未能載入頻道設定")))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  async function save(channel: Channel, patch: ChannelPatch) {
    setBusy(channel.channelId);
    setError("");
    setNotice("");
    try {
      await updateAdminWhatsappChannel({ channelId: channel.channelId, ...patch });
      setNotice("已儲存");
      load();
    } catch (cause) {
      setError(staffActionErrorText(cause, "未能儲存頻道設定"));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-label="WhatsApp 頻道" className="space-y-3 rounded-xl border bg-card p-4">
      <h2 className="text-lg font-semibold">頻道與電話卡</h2>
      <p className="text-sm text-muted-foreground">
        客戶訊息由已啟用的頻道接收；連結精靈預設用「連結預設」頻道。停用頻道後，其連結會回退到公司號碼。
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm">
          {notice}
        </p>
      ) : null}
      {loading ? <p role="status">正在載入頻道…</p> : null}
      {!loading && !channels.length ? (
        <p className="text-sm">未有頻道登記；請先套用資料庫遷移並重新載入。</p>
      ) : null}
      <ul className="grid gap-2">
        {channels.map((channel) => (
          <li key={channel.channelId} className="rounded border p-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-medium">
                {channel.label}
                {channel.isPrimary ? "（公司主線）" : ""}
                {channel.isLinkDefault ? " · 連結預設" : ""}
              </p>
              <p className="font-mono text-xs text-muted-foreground">{channel.channelId}</p>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1">
                電話
                <input
                  className="w-40 rounded border px-2 py-1 font-mono text-xs"
                  value={draftPhone[channel.channelId] ?? ""}
                  placeholder={channel.isPrimary ? "沿用公司號碼" : "852"}
                  onChange={(event) =>
                    setDraftPhone((current) => ({
                      ...current,
                      [channel.channelId]: event.target.value,
                    }))
                  }
                />
              </label>
              <Button
                size="sm"
                variant="outline"
                disabled={busy === channel.channelId}
                onClick={() =>
                  void save(channel, { waPhone: draftPhone[channel.channelId]?.trim() || null })
                }
              >
                儲存號碼
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={busy === channel.channelId}
                onClick={() => void save(channel, { enabled: !channel.enabled })}
              >
                {channel.enabled ? "停用" : "啟用"}
              </Button>
              {channel.isLinkDefault ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy === channel.channelId || !channel.enabled}
                  onClick={() => void save(channel, { isLinkDefault: true })}
                >
                  設為連結預設
                </Button>
              )}
              <Button
                size="sm"
                variant="outline"
                disabled={busy === channel.channelId || !channel.enabled}
                onClick={() =>
                  void save(channel, { serviceAutomation: !channel.serviceAutomation })
                }
              >
                {channel.serviceAutomation ? "關閉自動回覆" : "開啟自動回覆"}
              </Button>
            </div>
            <p className="mt-1 text-xs text-muted-foreground">
              {channel.enabled ? "已啟用" : "已停用"} ·{" "}
              {channel.serviceAutomation ? "自動回覆：開" : "自動回覆：關"} ·{" "}
              {channel.waPhone ? `wa.me/852…` : "號碼未設定"}
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
