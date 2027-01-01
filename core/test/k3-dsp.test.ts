import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gunzipSync } from 'fflate';
import { buildAndVerifyK3DspFiles, DSP_EXPECTED_SHA256, K3_FW_EXPECTED_BYTES } from '../src/fw/k3-dsp';
import { sha256Hex } from '../src/fw/container';
import { V5_X25_BLOB1_GZ_B64, V5_X30_BLOB1_GZ_B64 } from '../src/fw/k3-dsp-weights';

const LOCAL_K3_FW = '/mnt/d/Ricoh GR4 firmware Mod/firmware/reference/k3iii_v220/k3III_v220/fwdc233b.bin';

describe('k3-dsp', () => {
  it('embeds valid gzipped 668,416-byte Blob 1 weights', () => {
    for (const b64 of [V5_X30_BLOB1_GZ_B64, V5_X25_BLOB1_GZ_B64]) {
      const raw = gunzipSync(new Uint8Array(Buffer.from(b64, 'base64')));
      expect(raw.length).toBe(668_416);
    }
  });

  it('rejects wrong-sized input', async () => {
    await expect(buildAndVerifyK3DspFiles(new Uint8Array(1024), 'v5_x3.0')).rejects.toThrow(/SHA-256 mismatch/);
  });

  it.skipIf(!existsSync(LOCAL_K3_FW))('builds bit-exact DF_EX/DF_ID_S/DF_IP from official K-3 III v2.20', async () => {
    const fw = new Uint8Array(readFileSync(LOCAL_K3_FW));
    expect(fw.length).toBe(K3_FW_EXPECTED_BYTES);

    for (const preset of ['v5_x3.0', 'v5_x2.5', 'stock'] as const) {
      const out = await buildAndVerifyK3DspFiles(fw, preset);
      expect(out['DF_EX.BIN'].length).toBe(5_251_648);
      expect(out['DF_ID_S.BIN'].length).toBe(65_536);
      expect(out['DF_IP.BIN'].length).toBe(16_384);
      const exHash = await sha256Hex(out['DF_EX.BIN']);
      const idSHash = await sha256Hex(out['DF_ID_S.BIN']);
      const ipHash = await sha256Hex(out['DF_IP.BIN']);
      console.log(`preset=${preset} DF_EX=${exHash}`);
      expect(idSHash).toBe(DSP_EXPECTED_SHA256[preset].idS);
      expect(ipHash).toBe(DSP_EXPECTED_SHA256[preset].ip);
      expect(exHash).toBe(DSP_EXPECTED_SHA256[preset].ex);
    }
  });
});
