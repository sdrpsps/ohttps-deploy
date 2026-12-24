"use client";

import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { copyAsyncToClipboard, copyToClipboard, formatDate } from "@/lib/utils";
import type { Certificate } from "./types";

export type CertificateMaterialKind = "certificate" | "privateKey";

export type CertificateMaterialData = {
  certificateId: string;
  kind: CertificateMaterialKind;
  pem: string;
  fingerprint: string;
  notBefore: string;
  notAfter: string;
  sans: string[];
  fetchedAt: string;
};

type CertificateMaterialMeta = Omit<CertificateMaterialData, "kind" | "pem">;

export async function fetchCertificateMaterial(
  certificateId: string,
  kind: CertificateMaterialKind,
  signal?: AbortSignal,
): Promise<CertificateMaterialData> {
  const response = await fetch(`/api/certificates/${certificateId}/material`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ kind }),
    signal,
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(body?.error?.message ?? "获取证书内容失败");
  }
  return body.data as CertificateMaterialData;
}

type CertificateMaterialDialogProps = {
  certificate: Certificate | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export function CertificateMaterialDialog({
  certificate,
  open,
  onOpenChange,
}: CertificateMaterialDialogProps) {
  const [activeTab, setActiveTab] = useState<CertificateMaterialKind>("certificate");
  const [certificatePem, setCertificatePem] = useState<string | null>(null);
  const [privateKeyPem, setPrivateKeyPem] = useState<string | null>(null);
  const [privateKeyRevealed, setPrivateKeyRevealed] = useState(false);
  const [meta, setMeta] = useState<CertificateMaterialMeta | null>(null);
  const [loadingKind, setLoadingKind] = useState<CertificateMaterialKind | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKind, setCopiedKind] = useState<CertificateMaterialKind | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeSessionRef = useRef(0);

  const clearState = useCallback(() => {
    activeSessionRef.current += 1;
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setCertificatePem(null);
    setPrivateKeyPem(null);
    setPrivateKeyRevealed(false);
    setMeta(null);
    setLoadingKind(null);
    setError(null);
    setCopiedKind(null);
  }, []);

  const markCopied = useCallback((kind: CertificateMaterialKind) => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    setCopiedKind(kind);
    copyTimerRef.current = setTimeout(() => {
      setCopiedKind(null);
      copyTimerRef.current = null;
    }, 2000);
  }, []);

  const applyMeta = useCallback((data: CertificateMaterialData) => {
    setMeta({
      certificateId: data.certificateId,
      fingerprint: data.fingerprint,
      notBefore: data.notBefore,
      notAfter: data.notAfter,
      sans: data.sans,
      fetchedAt: data.fetchedAt,
    });
  }, []);

  const loadMaterial = useCallback(
    async (certId: string, kind: CertificateMaterialKind) => {
      const sessionId = activeSessionRef.current;
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;

      setLoadingKind(kind);
      setError(null);
      try {
        const data = await fetchCertificateMaterial(certId, kind, controller.signal);
        if (controller.signal.aborted || activeSessionRef.current !== sessionId) {
          return null;
        }
        applyMeta(data);
        if (kind === "certificate") {
          setCertificatePem(data.pem);
        } else {
          setPrivateKeyPem(data.pem);
        }
        return data;
      } catch (cause) {
        if (controller.signal.aborted || activeSessionRef.current !== sessionId) {
          return null;
        }
        const message = cause instanceof Error ? cause.message : "获取证书内容失败";
        setError(message);
        return null;
      } finally {
        if (activeSessionRef.current === sessionId && abortControllerRef.current === controller) {
          abortControllerRef.current = null;
          setLoadingKind(null);
        }
      }
    },
    [applyMeta],
  );

  useEffect(() => {
    if (!open || !certificate) {
      clearState();
      return;
    }

    clearState();
    setActiveTab("certificate");

    // Only fetch public certificate chain automatically; never auto-fetch private key.
    void loadMaterial(certificate.id, "certificate");

    return () => {
      clearState();
    };
  }, [open, certificate?.id, clearState, loadMaterial]);

  if (!certificate) return null;

  const handleCopyCertificate = async () => {
    if (!certificatePem) return;
    const ok = await copyToClipboard(certificatePem);
    if (ok) {
      markCopied("certificate");
      toast.success("证书公钥 (Fullchain) 已复制到剪贴板");
    } else {
      toast.error("复制失败，请手动选择复制");
    }
  };

  const handleCopyPrivateKey = async () => {
    if (privateKeyPem) {
      const ok = await copyToClipboard(privateKeyPem);
      if (ok) {
        markCopied("privateKey");
        toast.success("证书私钥 (Privkey) 已复制到剪贴板");
      } else {
        toast.error("复制失败，请手动选择复制");
      }
      return;
    }

    const sessionId = activeSessionRef.current;
    setLoadingKind("privateKey");
    setError(null);
    try {
      const result = await copyAsyncToClipboard(async () => {
        const data = await fetchCertificateMaterial(certificate.id, "privateKey");
        if (activeSessionRef.current === sessionId) {
          applyMeta(data);
          setPrivateKeyPem(data.pem);
        }
        return data.pem;
      });
      if (activeSessionRef.current !== sessionId) return;

      if (result.ok) {
        markCopied("privateKey");
        toast.success("证书私钥 (Privkey) 已复制到剪贴板");
      } else {
        setPrivateKeyRevealed(true);
        toast.warning("自动复制受限，已显示私钥内容，请手动复制");
      }
    } catch (cause) {
      if (activeSessionRef.current !== sessionId) return;
      const message = cause instanceof Error ? cause.message : "获取证书私钥失败";
      setError(message);
      toast.error(message);
    } finally {
      if (activeSessionRef.current === sessionId) {
        setLoadingKind(null);
      }
    }
  };

  const handleToggleRevealPrivateKey = async () => {
    if (privateKeyRevealed) {
      setPrivateKeyRevealed(false);
      return;
    }
    if (privateKeyPem) {
      setPrivateKeyRevealed(true);
      return;
    }
    const data = await loadMaterial(certificate.id, "privateKey");
    if (data) {
      setPrivateKeyRevealed(true);
    }
  };

  const handleRetry = () => {
    void loadMaterial(certificate.id, activeTab);
  };

  const isLoadingCertificate = loadingKind === "certificate";
  const isLoadingPrivateKey = loadingKind === "privateKey";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-5 text-primary" />
            <span>证书公钥与私钥</span>
          </DialogTitle>
          <DialogDescription>
            {certificate.name}（<span className="font-mono">{certificate.domain}</span>）
          </DialogDescription>
        </DialogHeader>

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            const nextTab = value as CertificateMaterialKind;
            setActiveTab(nextTab);
            setError(null);
            if (nextTab === "certificate" && !certificatePem && loadingKind !== "certificate") {
              void loadMaterial(certificate.id, "certificate");
            }
          }}
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="certificate">证书公钥 (fullchain.pem)</TabsTrigger>
            <TabsTrigger value="privateKey">证书私钥 (privkey.pem)</TabsTrigger>
          </TabsList>

          {error && (
            <Alert variant="destructive" className="mt-3">
              <AlertTriangle className="size-4" />
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span>{error}</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  disabled={loadingKind !== null}
                  onClick={handleRetry}
                >
                  <RefreshCw className="size-3" />
                  <span>重试</span>
                </Button>
              </AlertDescription>
            </Alert>
          )}

          <TabsContent value="certificate" className="mt-3 space-y-3">
            {meta && (
              <div className="space-y-2 rounded-lg border bg-muted/40 p-3 text-xs">
                <div className="grid gap-2 sm:grid-cols-2">
                  <div>
                    <span className="text-muted-foreground">有效期：</span>
                    <span className="font-mono text-foreground">
                      {formatDate(meta.notBefore)} ~ {formatDate(meta.notAfter)}
                    </span>
                  </div>
                  <div className="min-w-0">
                    <span className="text-muted-foreground">SHA-256 指纹：</span>
                    <code className="block truncate font-mono text-[11px] text-foreground" title={meta.fingerprint}>
                      {meta.fingerprint}
                    </code>
                  </div>
                </div>
                {meta.sans.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-muted-foreground">SAN：</span>
                    {meta.sans.map((san) => (
                      <Badge key={san} variant="secondary" className="font-mono text-[10px] font-normal">
                        {san}
                      </Badge>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-foreground">完整证书链内容 (Fullchain PEM)</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 gap-1 text-xs"
                disabled={!certificatePem || isLoadingCertificate}
                onClick={() => void handleCopyCertificate()}
              >
                {copiedKind === "certificate" ? (
                  <>
                    <Check className="size-3 text-emerald-500" />
                    <span>已复制</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3" />
                    <span>复制公钥</span>
                  </>
                )}
              </Button>
            </div>

            {isLoadingCertificate && !certificatePem ? (
              <div className="space-y-2 rounded-lg border bg-muted/20 p-3.5">
                <Skeleton className="h-3.5 w-3/4" />
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-5/6" />
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-2/3" />
              </div>
            ) : certificatePem ? (
              <pre className="max-h-72 overflow-auto rounded-lg border bg-slate-950 p-3.5 font-mono text-xs text-slate-100 select-all">
                <code>{certificatePem}</code>
              </pre>
            ) : (
              <div className="rounded-lg border border-dashed p-6 text-center text-xs text-muted-foreground">
                暂无可显示的证书公钥内容
              </div>
            )}
          </TabsContent>

          <TabsContent value="privateKey" className="mt-3 space-y-3">
            <Alert className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200 [&>svg]:text-amber-600 dark:[&>svg]:text-amber-400">
              <AlertTriangle className="size-4" />
              <AlertDescription className="text-xs leading-relaxed">
                私钥属于高敏感凭据，请勿泄露或粘贴至不受信任的位置。每次查看或复制都会记入操作审计日志，并在使用后注意清理剪贴板。
              </AlertDescription>
            </Alert>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">私钥内容 (Private Key PEM)</span>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 gap-1 text-xs"
                  disabled={isLoadingPrivateKey}
                  onClick={() => void handleToggleRevealPrivateKey()}
                >
                  {privateKeyRevealed ? (
                    <>
                      <EyeOff className="size-3" />
                      <span>隐藏私钥</span>
                    </>
                  ) : (
                    <>
                      <Eye className="size-3" />
                      <span>{isLoadingPrivateKey ? "加载中..." : "显示私钥"}</span>
                    </>
                  )}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="h-7 gap-1 text-xs"
                  disabled={isLoadingPrivateKey}
                  onClick={() => void handleCopyPrivateKey()}
                >
                  {copiedKind === "privateKey" ? (
                    <>
                      <Check className="size-3" />
                      <span>已复制</span>
                    </>
                  ) : (
                    <>
                      <Copy className="size-3" />
                      <span>{isLoadingPrivateKey ? "复制中..." : "复制私钥"}</span>
                    </>
                  )}
                </Button>
              </div>
            </div>

            {isLoadingPrivateKey && privateKeyRevealed && !privateKeyPem ? (
              <div className="space-y-2 rounded-lg border bg-muted/20 p-3.5">
                <Skeleton className="h-3.5 w-3/4" />
                <Skeleton className="h-3.5 w-full" />
                <Skeleton className="h-3.5 w-5/6" />
              </div>
            ) : privateKeyRevealed && privateKeyPem ? (
              <pre className="max-h-72 overflow-auto rounded-lg border bg-slate-950 p-3.5 font-mono text-xs text-slate-100 select-all">
                <code>{privateKeyPem}</code>
              </pre>
            ) : (
              <div className="rounded-lg border border-dashed bg-muted/30 p-8 text-center text-xs text-muted-foreground">
                私钥默认处于隐藏状态。点击上方「复制私钥」可直接按需复制，或点击「显示私钥」查看内容。
              </div>
            )}
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
