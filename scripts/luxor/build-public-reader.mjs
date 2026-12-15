// Build only the additive handler. The packaging step verifies and retains every earlier function member.
import {build} from "esbuild";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {join,dirname} from "node:path";
import {mkdtempSync,writeFileSync,linkSync,rmSync} from "node:fs";
const [rollback,expected,dest]=process.argv.slice(2);
if(!rollback||!dest||!/^[a-f0-9]{64}$/.test(expected))throw Error("Supply original Lambda ZIP, its SHA-256, and a new ZIP path.");
const root=fileURLToPath(new URL("../../",import.meta.url));
const bytes=await build({absWorkingDir:root,entryPoints:["src/luxor-exec/public-manual.ts"],platform:"node",target:"node22",format:"esm",write:false,bundle:true,legalComments:"none",banner:{js:'import {createRequire} from "node:module";const require=createRequire(import.meta.url);'}});
const pack=String.raw`import hashlib,pathlib,sys,zipfile
original,expected,out,reader,module=sys.argv[1:]
assert hashlib.sha256(pathlib.Path(original).read_bytes()).hexdigest()==expected
with zipfile.ZipFile(original) as old,zipfile.ZipFile(out,'x',zipfile.ZIP_DEFLATED) as new:
 assert set(old.namelist())=={'legacy.mjs','index.mjs','reference.json','reader.py','source.pdf','portable.mjs','runtime.whl'} and len(old.namelist())==7
 def add(name,content):
  entry=zipfile.ZipInfo(name,(1980,1,1,0,0,0));entry.compress_type=zipfile.ZIP_DEFLATED;entry.external_attr=0o100644<<16;new.writestr(entry,content)
 for name in old.namelist():add('previous.mjs' if name=='index.mjs' else name,old.read(name))
 add('public-manual.mjs',pathlib.Path(module).read_bytes());add('public-reader.py',pathlib.Path(reader).read_bytes())
 add('index.mjs',"""import {handler as previous} from './previous.mjs';
export async function handler(event,context){
 let body;try{if(!event.isBase64Encoded && typeof event.body==='string' && event.body.length<=900)body=JSON.parse(event.body);}catch{}
 if(body?.v===3 && ['public_manual','session_receipt'].includes(body.kind))return (await import('./public-manual.mjs')).publicManualHandler(event);
 return previous(event,context);
}
""")
assert pathlib.Path(out).stat().st_size<=50*1024**2
`;
// Supply the module as a file so the packer never waits for EOF on a multi-MiB JS bundle.
const temporary=mkdtempSync(join(dirname(dest),".bni-reader-"));
try {
  const module=join(temporary,"public-manual.mjs");
  const archive=join(temporary,"function.zip");
  writeFileSync(module,bytes.outputFiles[0].contents,{mode:0o600});
  execFileSync("python3",["-c",pack,rollback,expected,archive,join(root,"scripts/luxor/native-reader.py"),module],{stdio:["ignore","inherit","inherit"]});
  linkSync(archive,dest); // Publish only a completed ZIP; never overwrite an earlier artifact.
} finally { rmSync(temporary,{recursive:true,force:true}); }
