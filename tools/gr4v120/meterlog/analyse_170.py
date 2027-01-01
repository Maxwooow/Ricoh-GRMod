# SPDX-License-Identifier: GPL-2.0-only
"""Helpers used on test firmware 170's records (see README.md): the records of a folder in order, the timer unwrapped,
the blocks as arrays.  Edit B to the folder with the ML*.BIN files."""
import sys, glob, struct, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import read_ml
B = os.environ.get('ML_FOLDER', '.')
def load():
    out = []
    for p in sorted(glob.glob(B + '/ML*.BIN')):
        r = read_ml.parse(open(p, 'rb').read()); r['file'] = os.path.basename(p)[:-4]; r['boot'] = r['file'][2:5]; out.append(r)
    out.sort(key=lambda r: (r['boot'], r['seq']))
    return out

import numpy as np, math
def lum(r):
    c,n=r['columns'],r['rows']
    w=np.frombuffer(r['blocks'],dtype='<u4').reshape(n,5*c)
    return w[:,:c].astype(float)
def rgb(r):
    c,n=r['columns'],r['rows']
    w=np.frombuffer(r['blocks'],dtype='<u4').reshape(n,5*c)
    q=w[:,c:].reshape(n,c,4).astype(float)
    return q[:,:,1]/q[:,:,0], q[:,:,2]/q[:,:,0], q[:,:,3]/q[:,:,0]
def timeline(rs):
    ev={}
    for r in rs:
        for e in read_ml.events(r): ev[e]=1
    return ev

def unwrap(rs):
    """rs sorted by seq: gives each record r['ms'] (since first record) and returns events {(tick,what,a,b): ms} and commands."""
    rs=sorted(rs,key=lambda r:r['seq'])
    acc=0; prev=rs[0]['tick']
    for r in rs:
        d=(prev-r['tick'])&0xffffffff
        if d>=0x80000000: d-=1<<32      # a rolling record is older than the one written before it
        acc+=d; prev=r['tick']; r['ms']=acc/27000
    ev={}; cm={}
    for r in rs:
        for e in read_ml.events(r):
            if e not in ev: ev[e]=r['ms']-((e[0]-r['tick'])&0xffffffff)/27000
        for e in read_ml.commands(r)['last']:
            if e not in cm: cm[e]=r['ms']-((e[0]-r['tick'])&0xffffffff)/27000
    return rs,ev,cm
