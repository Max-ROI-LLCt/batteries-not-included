// Preserve the original R10 artifact; build an additive kit and standalone offline-verification module.
import {build} from "esbuild";
import {execFileSync} from "node:child_process";
const root="machine/public/readiness/buyer/";
await build({entryPoints:["machine/wallet-verifier.ts"],bundle:true,format:"esm",platform:"browser",minify:true,legalComments:"inline",outfile:root+"wallet-verifier-reviewed.mjs"});
execFileSync("python3",["-c",`
import hashlib,zipfile
from pathlib import Path
from zipfile import ZipFile,ZipInfo,ZIP_DEFLATED
r=Path("machine/public/readiness/buyer")
with ZipFile(r/"r10.zip") as old: files={n:old.read(n) for n in old.namelist() if not n.endswith("/")}
files["buyer/client.mjs"]=Path("machine/buyer/smart-client.mjs").read_bytes()
files["buyer/wallet-verifier.mjs"]=(r/"wallet-verifier-reviewed.mjs").read_bytes()
files["SMART-WALLET.md"]=Path("machine/buyer/SMART-WALLET.md").read_bytes()
files["SHA256SUMS"]="".join(hashlib.sha256(files[n]).hexdigest()+"  "+n+"\\n" for n in sorted(files) if n!="SHA256SUMS").encode()
with ZipFile(r/"r10-smart-reviewed.zip","w",compression=ZIP_DEFLATED,compresslevel=9) as out:
 for n,data in sorted(files.items()): out.writestr(ZipInfo(n,(2026,12,16,0,0,0)),data,compress_type=ZIP_DEFLATED,compresslevel=9)
`]);
