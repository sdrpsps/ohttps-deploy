import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/db";
import { certificates } from "@/db/schema";
import { CertificateStore } from "@/domain/certificate-store";
import { recordAudit } from "@/lib/audit";
import { loadConfig } from "@/lib/config";

export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "cache-control": "no-store, no-cache, must-revalidate",
  pragma: "no-cache",
};

const materialRequestSchema = z.object({
  kind: z.enum(["certificate", "privateKey"]),
}).strict();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const parsed = materialRequestSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "INVALID_INPUT", message: "invalid certificate material request" } },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const [certificate] = await db
    .select({
      id: certificates.id,
      name: certificates.name,
      domain: certificates.domain,
      currentVersionId: certificates.currentVersionId,
    })
    .from(certificates)
    .where(eq(certificates.id, id))
    .limit(1);

  if (!certificate) {
    return NextResponse.json(
      { error: { code: "NOT_FOUND", message: "certificate not found" } },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  if (!certificate.currentVersionId) {
    return NextResponse.json(
      { error: { code: "CERTIFICATE_NOT_SYNCED", message: "证书尚未同步或本地缓存缺失，请先同步证书" } },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const store = new CertificateStore(loadConfig().CERTIFICATE_STORAGE_DIR);
  const current = await store.getCurrent(certificate.id);
  if (!current) {
    return NextResponse.json(
      { error: { code: "CERTIFICATE_NOT_SYNCED", message: "证书尚未同步或本地缓存缺失，请先同步证书" } },
      { status: 404, headers: NO_STORE_HEADERS },
    );
  }

  const action = parsed.data.kind === "privateKey"
    ? "certificate.private_key_accessed"
    : "certificate.public_key_accessed";
  await recordAudit(request, action, "certificate", id);

  return NextResponse.json(
    {
      data: {
        certificateId: certificate.id,
        kind: parsed.data.kind,
        pem: parsed.data.kind === "privateKey" ? current.privateKeyPem : current.certificatePem,
        fingerprint: current.fingerprint,
        notBefore: current.notBefore.toISOString(),
        notAfter: current.notAfter.toISOString(),
        sans: current.sans,
        fetchedAt: current.fetchedAt.toISOString(),
      },
    },
    { status: 200, headers: NO_STORE_HEADERS },
  );
}
