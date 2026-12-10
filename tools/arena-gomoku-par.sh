#!/bin/bash
# usage: tools/arena-gomoku-par.sh A B pairs-per-proc [rule]  (4 procs, different seeds)
d=$(mktemp -d)
for s in 11 22 33 44; do SEED=$s node tools/arena-gomoku.mjs "$1" "$2" "$3" "${4:-renju}" > $d/$s.txt & done; wait
python3 - "$d" <<'P'
import re,math,sys
t=n=0
for s in (11,22,33,44):
    m=re.search(r'(\S+)/(\d+) =',open(f'{sys.argv[1]}/{s}.txt').read()); t+=float(m.group(1)); n+=int(m.group(2))
p=t/n; se=math.sqrt(p*(1-p)/n); el=-400*math.log10(1/p-1) if 0<p<1 else float('inf')
print(f"{t}/{n} = {100*p:.0f}% ±{196*se:.0f}%, Elo {el:.0f}")
P
