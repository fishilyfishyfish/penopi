#!/bin/bash
# usage: _par.sh A B pairs-per-proc  (4 procs, different seeds)
for s in 11 22 33 44; do SEED=$s node tools/arena-draughts.mjs "$1" "$2" "$3" > /tmp/dpar_$s.txt & done; wait
python3 - <<'P'
import re,math
t=n=0
for s in (11,22,33,44):
    m=re.search(r'(\S+)/(\d+) =',open(f'/tmp/dpar_{s}.txt').read()); t+=float(m.group(1)); n+=int(m.group(2))
p=t/n; se=math.sqrt(p*(1-p)/n); el=-400*math.log10(1/p-1) if 0<p<1 else float('inf')
print(f"{t}/{n} = {100*p:.0f}% ±{196*se:.0f}%, Elo {el:.0f}")
P
