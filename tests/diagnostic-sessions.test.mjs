import test from 'node:test'
import assert from 'node:assert/strict'
import {promises as fs} from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import AdmZip from 'adm-zip'
import {diagnose} from '../electron/diagnostics-core.mjs'
import {collectDiagnostics} from '../electron/diagnostics.mjs'

test('extracts unmet Forge/Fabric requirements and class version without ordinary class-loading warnings',()=>{
  const forge=diagnose("Missing or unsupported mandatory dependencies:\nMod ID: 'lib', Requested by: 'machines', Expected range: '[4.5,)', Actual version: '[MISSING]'")
  assert.match(forge[0].hint,/machines 需要 lib \[4.5,\).*未安装/)
  const fabric=diagnose("Mod 'Widgets' (widget) 1.0 requires version 2.0 or later of mod 'Core' (core), which is missing!")
  assert.match(fabric[0].hint,/widget 需要 core.*2\.0/)
  assert.match(diagnose('UnsupportedClassVersionError: class file version 65.0 but this runtime only recognizes class file versions up to 61.0')[0].hint,/Java 21.*Java 17/)
  assert.deepEqual(diagnose('[main/WARN] Error loading class: optional (java.lang.ClassNotFoundException: optional)\n[INFO] LevelStorageSource$LevelStorageAccess\n[INFO] depends on library'),[])
  assert.equal(diagnose('OutOfMemoryError: unable to create native thread')[0].id,'native-memory')
  assert.equal(diagnose('java.lang.OutOfMemoryError: Java heap space')[0].id,'memory')
  for(const [line,id] of [['HTTP 429','rate'],['HTTP 403','access'],['HTTP 404','unavailable'],['HTTP 503','download'],['EACCES','disk'],['文件哈希校验失败','integrity'],['java.util.zip.ZipException','archive'],['Failed loading config mod.toml','config']])
    assert.equal(diagnose(line)[0].id,id)
})
test('reports the deepest exception, stack JAR, and suspects only with evidence',()=>{
  const report=diagnose('Description: Rendering screen\njava.lang.RuntimeException: wrapper\nCaused by: java.lang.NullPointerException: widget\n\tat demo.Screen.draw(Screen.java:12) ~[%5BSample%5D%20mod.jar%23123!/:?]\nSuspected Mods:\n\tSample (sample), Version: 2.0\nStacktrace:\nOther (unrelated), Version: 1')
  const cause=report.find(r=>r.id==='exception')
  assert.match(cause.hint,/sample 2\.0/)
  assert.match(cause.hint,/\[Sample\] mod.jar/)
  assert(!cause.hint.includes('unrelated'))
  assert.match(cause.evidence.join(' '),/NullPointerException.*Screen\.java:12/)
})
async function fixture(t){
  const root=await fs.mkdtemp(path.join(os.tmpdir(),'cm-session-'))
  t.after(()=>fs.rm(root,{recursive:true,force:true}))
  for(const dir of ['mods','logs','crash-reports'])await fs.mkdir(path.join(root,dir))
  const instance={version:'1.21.1',loader:'neoforge',lastPlayed:Date.now()-3000,lastExit:{code:1,time:new Date().toISOString()}}
  const store={root,instance:()=>instance,directory:()=>root,data:{account:{name:'Player'}}}
  return {store,root,instance}
}
test('old crash and previous log stay selectable, never join current or pre-launch evidence',async t=>{
  const {store,root,instance}=await fixture(t)
  const crash=path.join(root,'crash-reports/old.txt')
  await fs.writeFile(crash,'OutOfMemoryError: OLD_CRASH')
  await fs.utimes(crash,new Date(1000),new Date(1000))
  await fs.writeFile(path.join(root,'launcher.previous.log'),'MixinApplyError OLD_RUN')
  await fs.writeFile(path.join(root,'logs/latest.log'),'java.util.zip.ZipException: broken.jar')
  let data=await collectDiagnostics(store,'id')
  assert.equal(data.summary.findings[0].source,'logs/latest.log')
  assert(data.logs.some(l=>!l.current&&l.findings.some(f=>f.id==='memory')))
  assert(!data.report.includes('OLD_'))
  instance.lastExit.code=0
  data=await collectDiagnostics(store,'id')
  assert.deepEqual(data.summary.findings,[])
  instance.lastError={time:new Date().toISOString(),message:'未找到可用的 Java 21 for Player\n--accessToken private-value'}
  data=await collectDiagnostics(store,'id')
  assert.equal(data.summary.findings[0].id,'java-path')
  assert.equal(data.summary.logs.length,0)
  assert(!/Player|private-value|broken\.jar/.test(data.report))
  assert.equal(data.summary.context.lastExit,null)
})
test('large previews remain valid JSON and the optional worker can identify NeoForge mods',async t=>{
  const {root,store}=await fixture(t)
  const zip=new AdmZip()
  zip.addFile('META-INF/neoforge.mods.toml',Buffer.from('[[mods]]\nmodId = "sample"\nversion = "1.4"'))
  await fs.writeFile(path.join(root,'mods/sample.jar'),zip.toBuffer())
  for(const name of ['launcher.log','logs/latest.log','logs/debug.log','crash-reports/1.txt','crash-reports/2.txt','hs_err_pid1.log','hs_err_pid2.log'])
    await fs.writeFile(path.join(root,name),Array.from({length:700},(_,i)=>'ERROR '+i+' '+String.fromCharCode(1).repeat(100)).join('\n')+'\nCaused by: java.lang.OutOfMemoryError')
  const quick=await collectDiagnostics(store,'id',{detailed:false})
  assert.equal(quick.summary.context.mods[0].id,undefined)
  const data=await collectDiagnostics(store,'id')
  assert.equal(data.summary.context.mods[0].id,'sample')
  assert.equal(data.summary.context.mods[0].version,'1.4')
  assert(data.characters<=64000)
  assert(JSON.parse(data.report).findings.some(f=>f.id==='memory'))
  assert.equal(data.logs.length,7)
})
