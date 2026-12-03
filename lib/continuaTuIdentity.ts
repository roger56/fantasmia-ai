/**
 * FANTASMIA — CONTINUA TU — Identità creatore NSU (solo Preview)
 * Percorso: AI/lib/continuaTuIdentity.ts
 *
 * I token dell'invito attestano partecipazione alla storia, NON la proprietà
 * dell'archivio AM. Per creare una storia da NSU o richiederne l'export AM
 * serve anche il JWT NSU firmato dal backend Fantasmia già esistente.
 * Questo modulo non modifica Redis, sessioni o TRACE.
 */
import type { NextApiRequest } from "next";
import crypto from "node:crypto";

export type NsuIdentity = {
  suName: string;
  nsuId: string;
  accessType: "local" | "remote";
};

export function authenticatedNsu(req: NextApiRequest): NsuIdentity | null {
  const auth = String(req.headers.authorization ?? "");
  if (!auth.startsWith("Bearer ")) return null;
  const [head, payload, signature, extra] = auth.slice(7).split(".");
  if (!head || !payload || !signature || extra) return null;
  const secret = process.env.ADMIN_JWT_SECRET;
  if (!secret) return null;
  const expected = crypto.createHmac("sha256", secret)
    .update(head + "." + payload).digest("base64url");
  const aa = Buffer.from(signature);
  const bb = Buffer.from(expected);
  if (aa.length !== bb.length || !crypto.timingSafeEqual(aa,bb)) return null;
  try {
    const header = JSON.parse(Buffer.from(head,"base64url").toString("utf8"));
    const claims = JSON.parse(Buffer.from(payload,"base64url").toString("utf8"));
    if(header.alg !== "HS256" || claims.role !== "NSU" ||
       typeof claims.exp !== "number" || claims.exp*1000 <= Date.now() ||
       typeof claims.su_name !== "string" ||
       typeof claims.nsu_id !== "string" ||
       !claims.su_name.trim() || !claims.nsu_id.trim())
      return null;
    return {
      suName: claims.su_name.trim(),
      nsuId: claims.nsu_id.trim(),
      accessType: claims.access_type === "remote" ? "remote" : "local",
    };
  } catch {
    return null;
  }
}
