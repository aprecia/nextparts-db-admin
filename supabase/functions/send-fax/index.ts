import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const FAX_FROM_EMAIL = Deno.env.get("FAX_FROM_EMAIL") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

const BUCKET = "order-fax";
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" },
  });
}

/**
 * 国内FAX番号をeFax宛メールアドレスへ変換する。
 * kintone側の既存変換ロジック（先頭0を落として81を付与）と揃えている。
 */
function toEfaxAddress(input: string): { address: string } | { error: string } {
  const raw = String(input ?? "")
    .trim()
    .replace(/[０-９＋]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
  let digits = raw.replace(/\D/g, "");
  if (raw.startsWith("+81")) digits = digits.replace(/^81/, "");
  else if (digits.startsWith("0")) digits = digits.slice(1);

  if (digits.length < 9 || digits.length > 10) {
    return { error: `FAX番号の桁数が正しくありません：${raw}` };
  }
  return { address: `81${digits}@efaxsend.com` };
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "POSTのみ対応しています" }, 405);
  if (!RESEND_API_KEY) return json({ error: "RESEND_API_KEY が未設定です" }, 500);
  if (!FAX_FROM_EMAIL) return json({ error: "FAX_FROM_EMAIL が未設定です" }, 500);

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

  let payload: Record<string, string | null>;
  try {
    payload = await req.json();
  } catch {
    return json({ error: "リクエストの形式が不正です" }, 400);
  }

  const supplierCode = payload.supplier_code || null;
  const toName = payload.to_name || null;
  const faxNumber = String(payload.fax_number ?? "").trim();
  const subject = String(payload.subject ?? "").trim() || "FAX送信";
  const message = String(payload.message ?? "").trim();
  const attachmentPath = String(payload.attachment_path ?? "").trim();
  const attachmentName = String(payload.attachment_name ?? "").trim() || "fax.pdf";

  if (!faxNumber) return json({ error: "FAX番号を入力してください" }, 400);
  if (!attachmentPath) return json({ error: "添付ファイルを指定してください" }, 400);

  const converted = toEfaxAddress(faxNumber);
  if ("error" in converted) return json({ error: converted.error }, 400);

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: userData } = token
    ? await admin.auth.getUser(token)
    : { data: { user: null } };
  const sender = userData?.user?.email ?? null;

  const { data: history, error: historyError } = await admin
    .from("fax送信履歴")
    .insert({
      supplier_code: supplierCode,
      宛先名: toName,
      宛先FAX番号: faxNumber,
      efaxアドレス: converted.address,
      件名: subject,
      本文: message || null,
      添付ファイル名: attachmentName,
      添付パス: attachmentPath,
      ステータス: "送信中",
      送信者: sender,
    })
    .select("id")
    .single();

  if (historyError) {
    return json({ error: `履歴の記録に失敗しました：${historyError.message}` }, 500);
  }

  const fail = async (reason: string, status = 500) => {
    await admin
      .from("fax送信履歴")
      .update({ ステータス: "送信失敗", エラー内容: reason })
      .eq("id", history.id);
    return json({ error: reason, history_id: history.id }, status);
  };

  const { data: file, error: downloadError } = await admin.storage
    .from(BUCKET)
    .download(attachmentPath);
  if (downloadError || !file) {
    return await fail(`添付ファイルを取得できませんでした：${downloadError?.message ?? "不明なエラー"}`);
  }

  const buffer = await file.arrayBuffer();
  if (buffer.byteLength > MAX_ATTACHMENT_BYTES) {
    return await fail(
      `添付ファイルが大きすぎます（${(buffer.byteLength / 1024 / 1024).toFixed(1)}MB／上限10MB）`,
      400,
    );
  }

  let resendBody: { id?: string; message?: string; name?: string };
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: FAX_FROM_EMAIL,
        to: [converted.address],
        subject,
        text: message || subject,
        attachments: [{ filename: attachmentName, content: toBase64(buffer) }],
      }),
    });
    resendBody = await response.json();
    if (!response.ok) {
      return await fail(`送信に失敗しました：${resendBody?.message ?? response.statusText}`);
    }
  } catch (e) {
    return await fail(`送信中にエラーが発生しました：${e instanceof Error ? e.message : String(e)}`);
  }

  await admin
    .from("fax送信履歴")
    .update({ ステータス: "送信成功", resend_id: resendBody?.id ?? null })
    .eq("id", history.id);

  return json({
    ok: true,
    history_id: history.id,
    to: converted.address,
    resend_id: resendBody?.id ?? null,
  });
});
