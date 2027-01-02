"""Identities of the official images the IIIx port is applied to: GR IIIx 1.72 / GR III 2.22
(generated port of tools/gr3x171, see tools/port/gr3-p4.json).

GR IIIx 1.72 and GR III 2.22 are the same build of one program (as 1.60 / 2.10): every function and data address
is identical; they differ only in identity bytes (camera name, project/product number, version,
build time, RTC epoch year). Probes accept either exact RTOS and look up the identity here.
"""
import hashlib

PROFILES = [
    dict(id='gr3x-hdf-1.72', camera='GR IIIx', tag='GR3X-HDF-172', filename='fwdc243b.bin',
         project=609, product=78490, version_word=0x01481414,
         container_sha256='de49792cadb04b6dbe814b57dcfbbb17ce63e42b2eb642bbc911f3fba67367ad',
         decoded_sha256='2e126d5860984e96eba1f6cbd6b270ab1097349eeabd69176d7cb239c9b54845',
         rtos_sha256='68b5160c283eac92430976dfd4dd28795bb529f8af79a61ed146eeeb4c21ea41'),
    dict(id='gr3-hdf-2.22', camera='GR III', tag='GR3-HDF-222', filename='fwdc239b.bin',
         project=588, product=78350, version_word=0x0216141e,
         container_sha256='90480f66fa1bf6f4b41ef08c2a2a9f54ddc3368d107433c5ab9cd717c6b56d9a',
         decoded_sha256='aad8d89c6efaf62bbd00a113bb08dd6249c3db965c07dfc66f8b693904dbb027',
         rtos_sha256='074289a9b1efeb8f570a9c9e76588faa644299a9963ac7ba555dfe6ea81961cc'),

]
RTOS_SHAS = {p['rtos_sha256'] for p in PROFILES}

def by_rtos(data):
    sha = hashlib.sha256(data).hexdigest()
    for p in PROFILES:
        if p['rtos_sha256'] == sha: return p
    raise ValueError('Unknown GR III / IIIx RTOS; refusing fixed addresses')

def by_container(raw):
    sha = hashlib.sha256(raw).hexdigest()
    for p in PROFILES:
        if p['container_sha256'] == sha: return p
    raise ValueError('Unknown GR III / IIIx official container')

def by_id(pid):
    for p in PROFILES:
        if p['id'] == pid: return p
    raise ValueError('Unknown profile id ' + str(pid))
