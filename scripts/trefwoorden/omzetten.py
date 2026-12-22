"""Zet de officiële SigLIP 2-gewichten (B/32, 256 px) om naar ONNX.
Haal eerst op: https://storage.googleapis.com/big_vision/siglip2/siglip2_b32_256.npz als b32.npz en
https://storage.googleapis.com/big_vision/gemma_tokenizer.model als tok.model. Draai daarna: omzetten.py en woorden.py."""
import numpy as np, onnx, sys
from onnx import helper as H, TensorProto as T, numpy_helper as N
Z=np.load('b32.npz',allow_pickle=False)
class B:
    def __init__(s): s.n=[];s.i=[];s.c=0
    def const(s,a,name=None):
        name=name or f'c{len(s.i)}'; s.i.append(N.from_array(np.asarray(a),name)); return name
    def op(s,t,ins,**k):
        s.c+=1; o=f'{t}_{s.c}'; s.n.append(H.make_node(t,ins,[o],name=o,**k)); return o
    def ln(s,x,p): return s.op('LayerNormalization',[x,s.const(p['scale'].astype(np.float32)),s.const(p['bias'].astype(np.float32))],axis=-1,epsilon=1e-6)
    def dense(s,x,k,b):
        x=s.op('MatMul',[x,s.const(k.astype(np.float32))]); return s.op('Add',[x,s.const(b.astype(np.float32))])
def get(pre,layer=None):
    d={}
    for k in Z.files:
        if k.startswith(pre):
            v=Z[k]; d[k[len(pre):].strip('/')]=v if layer is None else v[layer]
    return d
def sub(d,p): return {k[len(p)+1:]:v for k,v in d.items() if k.startswith(p+'/')}
def attn(b,q,kv,p,dim,heads):
    hd=dim//heads
    def proj(x,n): 
        return b.op('Transpose',[b.op('Reshape',[b.dense(x,p[n+'/kernel'].reshape(dim,dim),p[n+'/bias'].reshape(dim)),b.const(np.array([0,-1,heads,hd],np.int64))])],perm=[0,2,1,3])
    Q,K,V=proj(q,'query'),proj(kv,'key'),proj(kv,'value')
    a=b.op('MatMul',[Q,b.op('Transpose',[K],perm=[0,1,3,2])])
    a=b.op('Softmax',[b.op('Div',[a,b.const(np.float32(hd**.5))])],axis=-1)
    o=b.op('Reshape',[b.op('Transpose',[b.op('MatMul',[a,V])],perm=[0,2,1,3]),b.const(np.array([0,-1,dim],np.int64))])
    return b.dense(o,p['out/kernel'].reshape(dim,dim),p['out/bias'])
def mlp(b,x,p):
    x=b.dense(x,p['Dense_0/kernel'],p['Dense_0/bias']); x=b.op('Gelu',[x],approximate='tanh'); return b.dense(x,p['Dense_1/kernel'],p['Dense_1/bias'])
def blocks(b,x,pre,depth,dim,heads,scan):
    for i in range(depth):
        p=get(pre+'encoderblock',i) if scan else get(pre+f'encoderblock_{i}/')
        y=b.ln(x,sub(p,'LayerNorm_0')); y=attn(b,y,y,sub(p,'MultiHeadDotProductAttention_0'),dim,heads); x=b.op('Add',[x,y])
        y=b.ln(x,sub(p,'LayerNorm_1')); x=b.op('Add',[x,mlp(b,y,sub(p,'MlpBlock_0'))])
    return b.ln(x,get(pre+'encoder_norm/'))
def save(b,out,name,inp,odim,path):
    g=H.make_graph(b.n,name,[inp],[H.make_tensor_value_info(out,T.FLOAT,['b',odim])],b.i)
    m=H.make_model(g,opset_imports=[H.make_opsetid('',20)],producer_name='yelustudio'); m.ir_version=10
    onnx.save(m,path,save_as_external_data=False) if sum(len(i.raw_data) for i in b.i)<1.9e9 else onnx.save(m,path,save_as_external_data=True)
def l2(b,x): return b.op('Div',[x,b.op('ReduceL2',[x,b.const(np.array([-1],np.int64))],keepdims=1)])
def image(path):
    P='params/img/'; b=B(); dim=768
    x=b.op('Conv',['image',b.const(Z[P+'embedding/kernel'].transpose(3,2,0,1).astype(np.float32)),b.const(Z[P+'embedding/bias'].astype(np.float32))],strides=[32,32])
    x=b.op('Transpose',[b.op('Reshape',[x,b.const(np.array([0,dim,-1],np.int64))])],perm=[0,2,1])
    pe=[k for k in Z.files if k.startswith(P) and 'pos_embedding' in k][0]
    x=b.op('Add',[x,b.const(Z[pe].astype(np.float32))])
    scan=any(k.startswith(P+'Transformer/encoderblock/') for k in Z.files)
    x=blocks(b,x,P+'Transformer/',12,dim,12,scan)
    p=get(P+'MAPHead_0/')
    probe=b.op('Expand',[b.const(p['probe'].astype(np.float32)),b.op('Concat',[b.op('Shape',['image'],start=0,end=1),b.const(np.array([1,1],np.int64))],axis=0)])
    y=attn(b,probe,x,sub(p,'MultiHeadDotProductAttention_0'),dim,12)
    z=b.ln(y,sub(p,'LayerNorm_0')); y=b.op('Add',[y,mlp(b,z,sub(p,'MlpBlock_0'))])
    y=b.op('Reshape',[y,b.const(np.array([-1,dim],np.int64))])
    h=get(P+'head/')
    if h: y=b.dense(y,h['kernel'],h['bias'])
    save(b,l2(b,y),'siglip2_vision',H.make_tensor_value_info('image',T.FLOAT,['b',3,256,256]),dim,path)
def text(path):
    P='params/txt/'; b=B(); dim=768
    x=b.op('Gather',[b.const(Z[P+'Embed_0/embedding'].astype(np.float32)),'ids'],axis=0)
    x=b.op('Add',[x,b.const(Z[P+'pos_embedding'].astype(np.float32))])
    scan=any(k.startswith(P+'Encoder_0/encoderblock/') for k in Z.files)
    x=blocks(b,x,P+'Encoder_0/',12,dim,12,scan)
    x=b.op('Gather',[x,b.const(np.int64(-1))],axis=1)
    h=get(P+'head/'); x=b.dense(x,h['kernel'],h['bias'])
    save(b,l2(b,x),'siglip2_text',H.make_tensor_value_info('ids',T.INT64,['b',64]),dim,path)
if __name__=='__main__':
    image('vision.onnx'); text('text.onnx')
