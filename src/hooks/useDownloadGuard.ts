import { useCallback, useEffect, useRef, useState } from 'react';
import type { Translations } from '../i18n/translations';

export interface DownloadRecord {
  count: number;
  filename: string;
  atMs: number;
}

export interface DownloadToast {
  id: number;
  tone: 'info' | 'warning' | 'success';
  message: string;
}

export interface GuardedDownloadRequest {
  buttonId: string;
  format: string;
  signature: string;
  label: string;
  filename: string;
  onExecute: () => Promise<boolean | void> | boolean | void;
}

export function useDownloadGuard(t: Translations) {
  const [armedButtonId, setArmedButtonId] = useState<string | null>(null);
  const [records, setRecords] = useState<Record<string, DownloadRecord>>({});
  const [toast, setToast] = useState<DownloadToast | null>(null);

  const armTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const toastSeqRef = useRef(0);

  const clearArmTimer = useCallback(() => {
    if (armTimerRef.current !== null) {
      window.clearTimeout(armTimerRef.current);
      armTimerRef.current = null;
    }
  }, []);

  const clearToastTimer = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
  }, []);

  const showToast = useCallback(
    (tone: DownloadToast['tone'], message: string, durationMs = 4800) => {
      clearToastTimer();
      const id = ++toastSeqRef.current;
      setToast({ id, tone, message });
      toastTimerRef.current = window.setTimeout(() => {
        setToast((cur) => (cur?.id === id ? null : cur));
      }, durationMs);
    },
    [clearToastTimer],
  );

  const disarm = useCallback(() => {
    clearArmTimer();
    setArmedButtonId(null);
  }, [clearArmTimer]);

  const dismissToast = useCallback(() => {
    clearToastTimer();
    setToast(null);
  }, [clearToastTimer]);

  useEffect(() => {
    return () => {
      clearArmTimer();
      clearToastTimer();
    };
  }, [clearArmTimer, clearToastTimer]);

  const getRecord = useCallback(
    (format: string, signature: string): DownloadRecord | undefined => {
      return records[`${format}:${signature}`];
    },
    [records],
  );

  const triggerGuardedDownload = useCallback(
    async (req: GuardedDownloadRequest) => {
      const key = `${req.format}:${req.signature}`;
      const existing = records[key];

      // 1st click: arm the SAME button for confirmation (and warn immediately if already downloaded)
      if (armedButtonId !== req.buttonId) {
        clearArmTimer();
        setArmedButtonId(req.buttonId);
        armTimerRef.current = window.setTimeout(() => {
          setArmedButtonId((cur) => (cur === req.buttonId ? null : cur));
        }, 5500);

        if (existing) {
          showToast('warning', t.duplicateDownloadNotice(existing.filename), 5500);
        } else {
          showToast('info', t.confirmDownloadToast(req.label), 4500);
        }
        return;
      }

      // 2nd click on the SAME button: execute actual download
      clearArmTimer();
      setArmedButtonId(null);

      const res = await req.onExecute();
      if (res === false) return;

      const nextCount = (existing?.count ?? 0) + 1;
      setRecords((prev) => ({
        ...prev,
        [key]: {
          count: nextCount,
          filename: req.filename,
          atMs: Date.now(),
        },
      }));

      if (nextCount > 1) {
        showToast('warning', t.redownloadSuccessToast(req.filename, nextCount), 5000);
      } else {
        showToast('success', t.downloadSuccessToast(req.filename), 4200);
      }
    },
    [armedButtonId, clearArmTimer, records, showToast, t],
  );

  return {
    armedButtonId,
    toast,
    dismissToast,
    disarm,
    getRecord,
    triggerGuardedDownload,
  };
}
