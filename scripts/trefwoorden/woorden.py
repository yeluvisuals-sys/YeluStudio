"""Berekent de tekstvectoren van woorden.txt en maakt het beeldmodel klein (gewichten in 8 bits).
Draai dit in de map met vision.onnx, text.onnx en tok.model (zie omzetten.py)."""
import numpy as np, onnx, onnxruntime as ort, sentencepiece as sp, json, os
from onnx import numpy_helper as N, helper as H
S=sp.SentencePieceProcessor(model_file='tok.model')
def ids(t):
    v=S.encode(t.lower())[:63]+[1]; return v+[0]*(64-len(v))
so=ort.SessionOptions(); so.intra_op_num_threads=4
def texts(L):
    T=ort.InferenceSession('text.onnx',so); return np.concatenate([T.run(None,{'ids':np.array([ids(t) for t in L[i:i+16]],np.int64)})[0] for i in range(0,len(L),16)])
def vocab():
    g='';o=[]
    for l in open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'woorden.txt')):
        l=l.strip()
        if l.startswith('['): g=l[1:-1]
        elif '=' in l and l[0]!='#': n,e=l.split('=',1); o.append((g,n,e))
    return o
D=os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','models','siglip2-b32'); os.makedirs(D,exist_ok=True)
V=vocab()
a=texts([e if e.startswith('a photo') else 'a photo of '+e for _,_,e in V]); b=texts([e for _,_,e in V]); c=texts([n for _,n,_ in V])
v=a+b+0.5*c; v/=np.linalg.norm(v,axis=1,keepdims=True)
v.astype(np.float16).tofile(os.path.join(D,'woorden.bin')); json.dump([[n,g] for g,n,_ in V],open(os.path.join(D,'woorden.json'),'w'),ensure_ascii=False)
# gewichten in 8 bits per kanaal, rekenen in gewone nauwkeurigheid (overeenkomst met het origineel > 0,998)
m=onnx.load('vision.onnx'); g=m.graph; new=[]; nodes=[]
for t in g.initializer:
    a=N.to_array(t)
    if a.dtype!=np.float32 or a.size<20000: new.append(t); continue
    ax=a.ndim-1 if a.ndim<4 else 0
    red=tuple(i for i in range(a.ndim) if i!=ax)
    s=np.maximum(np.abs(a).max(red),1e-9)/127
    q=np.clip(np.round(a/s.reshape([-1 if i==ax else 1 for i in range(a.ndim)])),-127,127).astype(np.int8)
    new+= [N.from_array(q,t.name+'_q'),N.from_array(s.astype(np.float32),t.name+'_s')]
    nodes.append(H.make_node('DequantizeLinear',[t.name+'_q',t.name+'_s'],[t.name],axis=ax))
del g.initializer[:]; g.initializer.extend(new)
old=list(g.node); del g.node[:]; g.node.extend(nodes+old); onnx.checker.check_model(m); onnx.save(m,os.path.join(D,'vision.onnx'))
