import {_electron} from 'playwright'
import {promises as fs} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import AdmZip from 'adm-zip'

const root=await fs.mkdtemp(path.join(os.tmpdir(),'cm-curse-smoke-'))
const file=path.join(root,'test.zip'),dataRoot=path.join(root,'.minecraft')
const manifest={manifestType:'minecraftModpack',manifestVersion:1,name:'Smoke CF',minecraft:{version:'1.21.1',modLoaders:[{id:'neoforge-21.1.264',primary:true}]},files:[{projectID:123,fileID:321,required:true}]}
const zip=new AdmZip(),jar=new AdmZip()
zip.addFile('manifest.json',Buffer.from(JSON.stringify(manifest)))
zip.addFile('overrides/kubejs/demo.js',Buffer.from('demo'))
jar.addFile('META-INF/neoforge.mods.toml',Buffer.from('[[mods]]\nmodId="fixture"\nversion="1.0"'))
const bytes=jar.toBuffer(),local=path.join(root,'local.jar')
await fs.writeFile(file,zip.toBuffer())
await fs.writeFile(local,bytes)
let app
try{
  const exe=process.argv[2]
  app=await _electron.launch({executablePath:exe||path.resolve('node_modules/electron/dist/electron.exe'),timeout:20000,args:[...(exe?[]:['.']),'--user-data-dir='+path.join(root,'profile'),'--disable-gpu','--in-process-gpu'],
    env:{...process.env,CHENMENG_DATA_DIR:dataRoot,CHENMENG_CURSEFORGE_API_KEY:'fixture-test-key'}})
  const page=await app.firstWindow({timeout:12000}),errors=[]
  page.setDefaultTimeout(10000)
  page.on('pageerror',e=>errors.push(e.message))
  await page.locator('.launch').waitFor()
  await app.evaluate(({dialog},{file,local,size,hash})=>{
    dialog.showMessageBox=async(win,opts)=>{
      if(!opts.detail.includes('CurseForge 清单')||!opts.detail.includes('必选 1')||!opts.detail.includes('21.1.264'))throw Error('Incorrect confirmation')
      return {response:0,checkboxChecked:false}
    }
    dialog.showOpenDialog=async(win,opts)=>({canceled:false,filePaths:[opts.properties.includes('multiSelections')?local:file]})
    globalThis.fetch=async(url,opts)=>{
      if(!url.startsWith('https://api.curseforge.com/v1/')||opts.headers['x-api-key']!=='fixture-test-key')throw Error('Unexpected URL')
      if(url.endsWith('/mods/files'))return Response.json({data:[{id:321,modId:123,gameId:432,fileName:'fixture.jar',fileLength:size,hashes:[{algo:1,value:hash}],downloadUrl:null}]})
      return Response.json({data:[{id:123,gameId:432,classId:6,slug:'sample',allowModDistribution:false}]})
    }
  },{file,local,size:bytes.length,hash:createHash('sha1').update(bytes).digest('hex')})
  await page.locator('nav [title="实例"]').click()
  await page.locator('.pack-import button').click()
  await page.locator('.manual-files').waitFor()
  assert.match(await page.locator('.manual-files').innerText(),/fixture.jar/)
  await page.getByText('选择文件并重试',{exact:true}).click()
  await page.waitForFunction(async()=>(await window.launcher.jobs())[0]?.status==='completed')
  const state=await page.evaluate(()=>window.launcher.state())
  assert(!JSON.stringify(state).includes('fixture-test-key'))
  const instance=state.instances.find(i=>i.name==='Smoke CF')
  const dir=path.join(dataRoot,'versions',instance.directoryName)
  assert.equal(await fs.readFile(path.join(dir,'kubejs/demo.js'),'utf8'),'demo')
  assert.deepEqual(await fs.readFile(path.join(dir,'mods/fixture.jar')),bytes)
  await fs.writeFile(path.join(dir,'launcher.log'),"Mod 'Demo' (demo) 1.0 requires version 1 or later of mod 'Core' (core), which is missing!")
  await fs.writeFile(path.join(dir,'launcher.previous.log'),'java.lang.OutOfMemoryError: HISTORICAL')
  await page.locator('nav [title="诊断"]').click()
  await page.getByText(/demo 需要 core/).first().waitFor()
  await page.getByText('查看 launcher.log',{exact:true}).click()
  await page.locator('[aria-label="选择日志"]').selectOption('launcher.previous.log')
  await page.getByText('Java 内存耗尽',{exact:true}).waitFor()
  const preview=await page.locator('[aria-label="AI 诊断报告预览"]').inputValue()
  assert(!preview.includes('HISTORICAL'))
  const detailed=await page.evaluate(id=>window.launcher.diagnostics(id,true),instance.id)
  assert.equal(detailed.summary.context.mods[0].id,'fixture')
  assert.deepEqual(errors,[])
  console.log('PASS desktop CurseForge confirmation, restricted file, manual retry, isolated instance, diagnosis, history and JAR worker')
}finally{
  await app?.close()
  await fs.rm(root,{recursive:true,force:true,maxRetries:5})
}
