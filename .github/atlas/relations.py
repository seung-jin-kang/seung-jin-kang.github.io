"""Build reproducible in-corpus nearest neighbours and quantized LSA vectors."""
import gzip, json, re, pathlib, hashlib
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.decomposition import TruncatedSVD
from sklearn.preprocessing import normalize
from scipy.sparse import csr_matrix
root=pathlib.Path('ferroelectric-atlas')
cfg=json.loads((root/'config.js').read_text().split('const snapshot=')[-1].strip().rstrip(';'))
P=[]
for i in range(cfg['parts']):
    P.extend(json.loads((root/f'data/works-{i}.json').read_text()))
N=len(P)
assert N==cfg['count'] and len({p['id'] for p in P})==N
def doc(p):
    t=(p['t']+' '+p['t']+' '+p['h']).lower()
    for pattern,value in [(r'\bhzo\b|hafnium zirconium oxide|hf0\.5zr0\.5o2',' hzo '),(r'\bpfm\b|piezoresponse force microscopy',' pfm '),(r'\bforcs?\b|first.order reversal curves?',' forc '),(r'\bkpfm\b|kelvin probe force microscopy',' kpfm '),(r'\bpzt\b|lead zirconate titanate',' pzt ')]:
        t=re.sub(pattern,value,t)
    return t
X=TfidfVectorizer(stop_words='english',min_df=5,max_df=.75,sublinear_tf=True,ngram_range=(1,2),max_features=35000,dtype=np.float32).fit_transform(map(doc,P))
D=160
Z=normalize(TruncatedSVD(n_components=D,n_iter=5,random_state=42).fit_transform(X))
Q=np.rint(Z*127).astype('int8')
Z=normalize(Q.astype('float32'))
rows=np.repeat(np.arange(N),[len(p['o']) for p in P])
cols=np.array([j for p in P for j in p['o']])
R=csr_matrix((np.ones(len(rows),dtype=np.float32),(rows,cols)),shape=(N,N))
C=R.maximum(R.T)
R=normalize(R)
RT=R.T.tocsr()
K=6
out=np.zeros((3,N,K),dtype='<u4')
def top(v,b,t,lo):
    v[np.arange(len(v)),np.arange(b,b+len(v))]=-1
    for k in range(K):
        j=v.argmax(1)
        a=np.arange(len(v))
        out[t,b:b+len(v),k]=np.where(v[a,j]>=lo,j+1,0)
        v[a,j]=-1
for b in range(0,N,256):
    sl=slice(b,min(b+256,N))
    s=Z[sl]@Z.T
    np.maximum(s,0,out=s)
    r=(R[sl]@RT).toarray()
    h=.35*s+.30*r
    ii,jj=C[sl].nonzero()
    h[ii,jj]+=.35
    top(r,b,0,.001)
    top(s,b,1,.35)
    top(h,b,2,.15)
assert (out>0).sum()>N*8
for t in range(3):
    assert not np.any(out[t]==np.arange(1,N+1)[:,None])
ids='\n'.join(p['id'] for p in P)
with gzip.GzipFile(filename=str(root/'relations.bin.gz'),mode='wb',mtime=0) as f:
    f.write(np.array([N,D,K],dtype='<u4').tobytes())
    f.write(hashlib.sha256(ids.encode()).digest())
    f.write(out.tobytes())
    f.write(Q.tobytes())
print('Validated',N,'documents',X.shape,(out>0).sum(axis=(1,2)))
