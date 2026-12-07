const encoder = new TextEncoder();
const hmac = { name: "HMAC", hash: "SHA-256" };
const maxAgeSeconds = 86400;

export async function telegramIdentity(initData, botToken, now = Date.now()) {
  if (typeof initData !== "string" || !initData || initData.length > 8192) return null;
  const fields = new URLSearchParams(initData);
  if (new Set(fields.keys()).size !== fields.size) return null;

  const hash = fields.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return null;
  const authDate = Number(fields.get("auth_date"));
  const age = Math.floor(now / 1000) - authDate;
  if (!Number.isSafeInteger(authDate) || authDate <= 0 || age < -60 || age > maxAgeSeconds) return null;

  fields.delete("hash");
  fields.sort();
  const check = Array.from(fields, ([name, value]) => `${name}=${value}`).join("\n");
  const webAppKey = await crypto.subtle.importKey("raw", encoder.encode("WebAppData"), hmac, false, ["sign"]);
  const secret = await crypto.subtle.sign("HMAC", webAppKey, encoder.encode(botToken));
  const botKey = await crypto.subtle.importKey("raw", secret, hmac, false, ["verify"]);
  const signature = Uint8Array.from(hash.match(/../g), byte => Number.parseInt(byte, 16));
  if (!await crypto.subtle.verify("HMAC", botKey, signature, encoder.encode(check))) return null;

  try {
    const user = JSON.parse(fields.get("user") || "null");
    if (!Number.isSafeInteger(user?.id) || user.id <= 0) return null;
    return {
      telegram_id: user.id,
      first_name: typeof user.first_name === "string" ? user.first_name : "",
      username: typeof user.username === "string" ? user.username : "",
      photo_url: typeof user.photo_url === "string" ? user.photo_url : ""
    };
  } catch {
    return null;
  }
}
