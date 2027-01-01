import { useEffect, useRef, useState } from 'react';
import { buildAndVerifyK3DspFiles } from '@grmod/core';
import type { DspWeightPreset } from '@grmod/core';
import { Segmented } from '../components';
import { host, HostError, isMobile } from '../host';
import { t } from '../i18n';

const K3_PAGE_URL = 'https://www.ricoh-imaging.co.jp/english/support/digital/k-3-3.html';

/** Session cache so switching weight presets does not re-download the 33 MB K-3 III archive. */
let cachedK3Fw: Uint8Array | null = null;

function downloadBlob(name: string, data: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([data as unknown as BlobPart], { type: 'application/octet-stream' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function fmtMB(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1);
}

/**
 * Compact companion builder inside the Modern DSP AI AF capsule:
 * downloads official Pentax K-3 Mark III v2.20 directly from Ricoh's site (via GRMod's
 * native /api/firmware/download proxy) or reads a local fwdc233b.bin, builds & verifies
 * DF_EX.BIN / DF_ID_S.BIN / DF_IP.BIN locally, and writes them to the microSD card root.
 */
export function DspCardTool() {
  const [preset, setPreset] = useState<DspWeightPreset>('v5_x3.0');
  const [busy, setBusy] = useState<'download' | 'build' | null>(null);
  const [progress, setProgress] = useState<{ received: number; total: number } | null>(null);
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => () => { abortRef.current?.abort(); }, []);

  async function saveBuiltFiles(fwBytes: Uint8Array): Promise<void> {
    setBusy('build');
    setProgress(null);
    // Let React paint the "Building..." state before synchronous parseFrames + gunzip.
    await new Promise((r) => setTimeout(r, 20));
    const files = await buildAndVerifyK3DspFiles(fwBytes, preset);
    if (host.available && !isMobile) {
      const dir = await host.pickDirectory(t('dspPickDir'));
      if (!dir) return;
      await host.write(host.join(dir, 'DF_EX.BIN'), files['DF_EX.BIN']);
      await host.write(host.join(dir, 'DF_ID_S.BIN'), files['DF_ID_S.BIN']);
      await host.write(host.join(dir, 'DF_IP.BIN'), files['DF_IP.BIN']);
      await host.reveal(host.join(dir, 'DF_EX.BIN'));
      setStatus({ kind: 'ok', text: t('dspWrittenOk', { dir }) });
    } else {
      downloadBlob('DF_EX.BIN', files['DF_EX.BIN']);
      downloadBlob('DF_ID_S.BIN', files['DF_ID_S.BIN']);
      downloadBlob('DF_IP.BIN', files['DF_IP.BIN']);
      setStatus({ kind: 'ok', text: t('dspDownloadedOk') });
    }
  }

  async function onDownloadAndWrite(): Promise<void> {
    setStatus(null);
    let timer: ReturnType<typeof setInterval> | null = null;
    try {
      let fwBytes = cachedK3Fw;
      if (!fwBytes) {
        setBusy('download');
        setProgress({ received: 0, total: 32_799_443 });
        const ac = new AbortController();
        abortRef.current = ac;
        timer = setInterval(async () => {
          try {
            const p = await host.firmwareProgress();
            if (p.active) setProgress({ received: p.received, total: p.total });
          } catch { /* ignore transient poll errors */ }
        }, 300);
        const res = await host.firmwareDownload('K3III', '2.20', ac.signal);
        clearInterval(timer);
        timer = null;
        abortRef.current = null;
        fwBytes = res.data;
        cachedK3Fw = fwBytes;
      }
      await saveBuiltFiles(fwBytes);
    } catch (e) {
      if (e instanceof HostError && e.code === 'cancelled') {
        setStatus(null);
      } else {
        setStatus({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
      }
    } finally {
      if (timer) clearInterval(timer);
      abortRef.current = null;
      setBusy(null);
      setProgress(null);
    }
  }

  async function onLocalFile(file: File | undefined): Promise<void> {
    if (!file) return;
    setStatus(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      await saveBuiltFiles(bytes);
      cachedK3Fw = bytes;
    } catch (e) {
      setStatus({ kind: 'err', text: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  function onCancel(): void {
    abortRef.current?.abort();
  }

  function onOpenRicohPage(): void {
    if (host.available) {
      void host.firmwarePage('K3III', '2.20');
    } else {
      window.open(K3_PAGE_URL, '_blank', 'noopener,noreferrer');
    }
  }

  const pct = progress && progress.total > 0 ? Math.min(100, Math.round((progress.received / progress.total) * 100)) : 0;

  return (
    <div className="dsp-tool">
      <div className="dsp-tool-row">
        <span className="muted small">{t('dspPresetLabel')}</span>
        <Segmented<DspWeightPreset>
          value={preset}
          onChange={setPreset}
          options={[
            { value: 'v5_x3.0', label: t('dspPresetV30') },
            { value: 'v5_x2.5', label: t('dspPresetV25') },
            { value: 'stock', label: t('dspPresetStock') },
          ]}
        />
      </div>

      <div className="dsp-tool-actions">
        {host.available && !isMobile && (
          <button
            type="button"
            className="btn primary small"
            disabled={busy !== null}
            onClick={() => void onDownloadAndWrite()}
          >
            {busy === 'download'
              ? t('dspDownloading')
              : busy === 'build'
                ? t('dspBuilding')
                : cachedK3Fw
                  ? t('dspWriteCached')
                  : t('dspDownloadBtn')}
          </button>
        )}
        {busy === 'download' && (
          <button type="button" className="btn small" onClick={onCancel}>
            {t('cancel')}
          </button>
        )}
        <button
          type="button"
          className="btn small"
          disabled={busy !== null}
          onClick={() => fileRef.current?.click()}
        >
          {t('dspLocalBtn')}
        </button>
        <button type="button" className="btn small ghost" onClick={onOpenRicohPage}>
          {t('dspRicohPage')}
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".bin"
          hidden
          onChange={(e) => void onLocalFile(e.target.files?.[0])}
        />
      </div>

      {busy === 'download' && progress && (
        <div className="dsp-tool-prog">
          <div className="dsp-tool-bar"><i style={{ width: `${pct}%` }} /></div>
          <span className="muted small">
            {fmtMB(progress.received)} / {fmtMB(progress.total)} MB ({pct}%)
          </span>
        </div>
      )}

      {status && (
        <p className={`dsp-tool-msg small ${status.kind === 'err' ? 'dsp-err' : 'dsp-ok'}`}>
          {status.text}
        </p>
      )}

      <p className="dsp-tool-hint muted small">{t('dspDeployHint')}</p>
    </div>
  );
}
