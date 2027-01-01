import { gunzipSync } from 'fflate';
import { FirmwareError, parseFrames, sectionData, sectionsOf, sha256Hex } from './container';
import { V5_X25_BLOB1_GZ_B64, V5_X30_BLOB1_GZ_B64 } from './k3-dsp-weights';

export type DspWeightPreset = 'v5_x3.0' | 'v5_x2.5' | 'stock';

export const K3_FW_EXPECTED_BYTES = 35_106_716;
export const K3_FW_EXPECTED_SHA256 = '3c9d466b8160689867af2f58ff2cf0bf3363bc3b42daff43685a33171b91eb1a';

const DSP_EXPECTED_SIZE = 0x400000; // 4,194,304 B
const EX_PAYLOAD_SIZE = 0x3ec000;   // 4,112,384 B
const ID_S_OFFSET = 0x3ec000;
const ID_S_SIZE = 0x10000;          // 65,536 B
const IP_OFFSET = 0x3fc000;
const IP_SIZE = 0x4000;             // 16,384 B

const CHUNK0_DEST_VA = 0x52100000;
const CHUNK1_DEST_VA = 0x52960000;

const K3_RTOS_BASE = 0x52500000;
const WEIGHTS_VA_START = 0x53932548;
const WEIGHTS_VA_END = 0x53a48768;
const WEIGHTS_SIZE = WEIGHTS_VA_END - WEIGHTS_VA_START; // 1,139,232 B

const BLOB1_OFFSET = 9408;
const BLOB1_END = 0xa57c0;
const BLOB1_SIZE = BLOB1_END - BLOB1_OFFSET; // 668,416 B

export const DSP_EXPECTED_SHA256: Record<DspWeightPreset, { ex: string; idS: string; ip: string }> = {
  'v5_x3.0': {
    ex: '39fb5f37abf828f2467372da749990367a692046dad23f7dba5ccdc9fcdb8e17',
    idS: '3d3ebf29622323bb4a203347feaf676aeac110a7b1181604270a1ae0c22b0a2a',
    ip: 'cf409a84f3f2d8fac1491634ecda882c9d76b3439c2423da1b31950463a52067',
  },
  'v5_x2.5': {
    ex: '0c0bec6861e789b07311539f16be07d594cef4e9342c66d08bf7c7a013a67f82',
    idS: '3d3ebf29622323bb4a203347feaf676aeac110a7b1181604270a1ae0c22b0a2a',
    ip: 'cf409a84f3f2d8fac1491634ecda882c9d76b3439c2423da1b31950463a52067',
  },
  stock: {
    ex: 'b16788a16a11ecc2c007d26888a56195b2b4e1bec8aa05b74ea6789803ae8d44',
    idS: '3d3ebf29622323bb4a203347feaf676aeac110a7b1181604270a1ae0c22b0a2a',
    ip: 'cf409a84f3f2d8fac1491634ecda882c9d76b3439c2423da1b31950463a52067',
  },
};

export interface DspCardFiles {
  'DF_EX.BIN': Uint8Array;
  'DF_ID_S.BIN': Uint8Array;
  'DF_IP.BIN': Uint8Array;
}

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function presetBlob1(preset: DspWeightPreset): Uint8Array | null {
  if (preset === 'stock') return null;
  const gz = decodeBase64(preset === 'v5_x3.0' ? V5_X30_BLOB1_GZ_B64 : V5_X25_BLOB1_GZ_B64);
  const raw = gunzipSync(gz);
  if (raw.length !== BLOB1_SIZE) {
    throw new FirmwareError(`Embedded Blob 1 weight size mismatch: ${raw.length} != ${BLOB1_SIZE}`);
  }
  return raw;
}

/**
 * Extract DF_EX.BIN, DF_ID_S.BIN and DF_IP.BIN from an official Pentax K-3 Mark III v2.20
 * firmware binary (`fwdc233b.bin`), optionally patching in our open-source INT16 Blob 1 weights.
 */
export function buildK3DspFiles(k3Firmware: Uint8Array, preset: DspWeightPreset = 'v5_x3.0'): DspCardFiles {
  if (k3Firmware.length !== K3_FW_EXPECTED_BYTES) {
    throw new FirmwareError(
      `Expected Pentax K-3 Mark III v2.20 fwdc233b.bin (${K3_FW_EXPECTED_BYTES} bytes), got ${k3Firmware.length} bytes`,
    );
  }
  const parsed = parseFrames(k3Firmware);
  const sections = sectionsOf(parsed.decoded);
  const dspSec = sections.find((s) => s.name === 'DSP');
  const rtosSec = sections.find((s) => s.name === 'RTOS');
  if (!dspSec || !rtosSec) {
    throw new FirmwareError('Missing DSP or RTOS section in K-3 Mark III firmware');
  }
  const dsp = sectionData(parsed.decoded, dspSec);
  const rtos = sectionData(parsed.decoded, rtosSec);
  if (dsp.length !== DSP_EXPECTED_SIZE) {
    throw new FirmwareError(`Unexpected K-3 III DSP section size: ${dsp.length}`);
  }
  const rtosOff = WEIGHTS_VA_START - K3_RTOS_BASE;
  if (rtosOff + WEIGHTS_SIZE > rtos.length) {
    throw new FirmwareError(`Unexpected K-3 III RTOS section size: ${rtos.length}`);
  }

  const exPayload = dsp.subarray(0, EX_PAYLOAD_SIZE);
  const idS = new Uint8Array(dsp.subarray(ID_S_OFFSET, ID_S_OFFSET + ID_S_SIZE));
  const ip = new Uint8Array(dsp.subarray(IP_OFFSET, IP_OFFSET + IP_SIZE));

  const weights = new Uint8Array(rtos.subarray(rtosOff, rtosOff + WEIGHTS_SIZE));
  const blob1 = presetBlob1(preset);
  if (blob1) {
    weights.set(blob1, BLOB1_OFFSET);
  }

  // DF_EX.BIN container:
  //   16B header: u32le(2, 0, 0, 0)
  //   8B chunk0 header: u32le(EX_PAYLOAD_SIZE, CHUNK0_DEST_VA) + exPayload
  //   8B chunk1 header: u32le(WEIGHTS_SIZE, CHUNK1_DEST_VA)    + weights
  const totalEx = 16 + 8 + EX_PAYLOAD_SIZE + 8 + WEIGHTS_SIZE;
  const ex = new Uint8Array(totalEx);
  const dv = new DataView(ex.buffer);
  dv.setUint32(0, 2, true);
  dv.setUint32(4, 0, true);
  dv.setUint32(8, 0, true);
  dv.setUint32(12, 0, true);
  dv.setUint32(16, EX_PAYLOAD_SIZE, true);
  dv.setUint32(20, CHUNK0_DEST_VA, true);
  ex.set(exPayload, 24);
  const c1Off = 24 + EX_PAYLOAD_SIZE;
  dv.setUint32(c1Off, WEIGHTS_SIZE, true);
  dv.setUint32(c1Off + 4, CHUNK1_DEST_VA, true);
  ex.set(weights, c1Off + 8);

  return {
    'DF_EX.BIN': ex,
    'DF_ID_S.BIN': idS,
    'DF_IP.BIN': ip,
  };
}

/** Build and verify SHA-256 of DF_EX.BIN, DF_ID_S.BIN and DF_IP.BIN. */
export async function buildAndVerifyK3DspFiles(
  k3Firmware: Uint8Array,
  preset: DspWeightPreset = 'v5_x3.0',
): Promise<DspCardFiles> {
  const fwHash = await sha256Hex(k3Firmware);
  if (fwHash !== K3_FW_EXPECTED_SHA256) {
    throw new FirmwareError(`Input file is not Pentax K-3 Mark III v2.20 fwdc233b.bin (SHA-256 mismatch)`);
  }
  const files = buildK3DspFiles(k3Firmware, preset);
  const expect = DSP_EXPECTED_SHA256[preset];
  const [exHash, idSHash, ipHash] = await Promise.all([
    sha256Hex(files['DF_EX.BIN']),
    sha256Hex(files['DF_ID_S.BIN']),
    sha256Hex(files['DF_IP.BIN']),
  ]);
  if (idSHash !== expect.idS || ipHash !== expect.ip) {
    throw new FirmwareError('DSP ID_S/IP checksum mismatch after extraction');
  }
  if (exHash !== expect.ex) {
    throw new FirmwareError(`DF_EX.BIN checksum mismatch for ${preset}: got ${exHash}`);
  }
  return files;
}
