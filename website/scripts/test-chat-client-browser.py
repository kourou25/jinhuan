"""Playwright + Chromium. Exercise the site's actual API and settings with synthetic, offline requests."""
import argparse
from pathlib import Path

from playwright.sync_api import sync_playwright


def harness(root):
    app = (root / 'app.js').read_text(encoding='utf-8')

    def part(start, end):
        a = app.index(start)
        return app[a:app.index(end, a)]

    return '\n'.join([
        (root / 'chat-rpc-routes.js').read_text(encoding='utf-8').replace('export function', 'function'),
        part('function h(tag, attrs, ...kids)', '// 原生 append'),
        part('function apiResult(', 'let toastTimer'),
        part('function chatCommandId()', '\n}') + '\n}',
        part('function shareChatSource()', 'function chatOwnRightSettings()'),
        """const S={me:{id:20}}, groups=[{id:8},{id:1,anon:{}},{id:33,abyss:{}}]
const findGroup=id=>groups.find(group=>group.id===id)
const requests=[], sockets=[], warnings=[]
const toast=msg=>warnings.push(msg)
let chatRealtime=null
const fetch=async (url,init)=>{
  requests.push({url,headers:init.headers,body:init.body instanceof FormData ? init.body : JSON.parse(init.body)})
  return Response.json({}, {headers:{'x-jinhuan-chat-replay':'1'}})
}
function assert(ok,label){if(!ok) throw Error(label)}
function mount(id) { S.me={id}; document.body.replaceChildren(chatSourceSettings()); return document.querySelector('input') }
function label(m, prev) {
  const dayOf=()=>1, botMessage=false
""",
        part('const cont = prev && !prev.deleted', '\n'),
        "const badge = " + part('!botMessage && !m.deleted && !m.system_kind && [', ",\n      h('time'"),
        """const header=h('div',{class:'cm-head'},!cont && badge)
document.body.append(header)
return header.innerText
}
window.run=async mobile=>{
  const send=(body, group=8)=>api('/chat/groups/'+group+'/messages',{method:'POST',body})
  const check=(value,want)=>assert(value===want,'unexpected source '+value+' vs '+want)
  const form=new FormData(), file=new File(['sample'],'sample.txt',{type:'text/plain'})
  form.append('field','first')
  form.append('file',file)
  form.append('field','second')
  form.append('body','unchanged')
  const initial=mount(20)
  assert(initial.checked,'default on')
  await send(form)
  check(requests.at(-1).body.get('client_source'),'web')
  initial.click()
  assert(!mount(20).checked,'explicit off persists')
  await send(form)
  check(requests.at(-1).body.get('client_source'),null)
  mount(20).click()
  await send(form)
  const sent=requests.at(-1).body
  assert(!form.has('client_source') && form!==sent,'must not mutate original FormData')
  check(sent.get('client_source'),'web')
  assert([...sent.keys()].join()==='field,file,field,body,client_source','field order')
  assert(sent.getAll('field').join()==='first,second','duplicate fields')
  const received=sent.get('file')
  assert(received.name===file.name && received.type===file.type && await received.text()==='sample','file')
  const other=mount(30)
  assert(other.checked,'fresh account defaults on')
  other.click()
  await send(form)
  check(requests.at(-1).body.get('client_source'),null)
  const input=mount(20)
  assert(input.checked,'user preference')
  input.click()
  assert(!mount(30).checked,'other account stays off')
  assert(!mount(20).checked,'explicit off survives account switch')
  await send(form)
  check(requests.at(-1).body.get('client_source'),null)
  await send(sent)
  check(requests.at(-1).body.get('client_source'),null)
  check(sent.get('client_source'),'web')
  const message={body:'hello',command_id:'test-command-12345',favorite:{id:17,version:'v1',editedCaption:true}}
  await send({...message,client_source:'web'})
  check(requests.at(-1).body.client_source,undefined)
  const enabled=mount(20)
  enabled.click()
  for(const group of [1,33]) {
    await send(form,group)
    check(requests.at(-1).body.get('client_source'),null)
    await send(message,group)
    check(requests.at(-1).body.client_source,undefined)
  }
  await send(message)
  assert(!('client_source' in message) && requests.at(-1).body.favorite.editedCaption,'JSON copy & favorite')
  check(requests.at(-1).body.client_source,'web')
  await api('/chat/favorites/17/prepare',{method:'POST',body:{nonce:'abc'}})
  check(requests.at(-1).body.client_source,undefined)
  chatRealtime={isSessionBlocked:()=>false,request:async x=>{sockets.push(x); return {status:200,data:{}}}}
  await send(message)
  check(sockets.at(-1).body.client_source,'web')
  chatRealtime.request=async x=>{sockets.push(x);throw Object.assign(Error(),{chatRpcFallback:true,chatRpcDispatched:true})}
  await send(message)
  const retry=requests.at(-1)
  assert(retry.url.startsWith('/api/chat-rpc/v1?') && retry.headers['x-jinhuan-chat-user']==='20','replay')
  assert(retry.body.command_id===message.command_id && JSON.stringify(sockets.at(-1).body)===JSON.stringify(retry.body),'same request')
  enabled.click()
  await send(message)
  check(sockets.at(-1).body.client_source,undefined)
  check(requests.at(-1).body.client_source,undefined)
  Object.defineProperty(window,'localStorage',{get(){throw Error('blocked')}})
  const blocked=mount(20)
  blocked.click()
  assert(!blocked.checked && warnings.length===1,'storage denied')
  await send(form)
  check(requests.at(-1).body.get('client_source'),null)
  const m={user:{id:20,username:'tester'},created_at:500,client_source:'web'}
  const text=src=>'('+(mobile?'':'Love from ')+src+')'
  assert(label(m)===text('WEB') && label(m,m)==='','continuous messages')
  for(const src of ['cli','app']) assert(label({...m,client_source:src},m)===text(src.toUpperCase()),'source changed')
  for(const extra of [{deleted:true},{system_kind:'join'},{client_source:'unexpected'}]) assert(label({...m,...extra})==='','hidden')
}""",
    ])


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--chromium')
    parser.add_argument('--built', action='store_true')
    args = parser.parse_args()
    directory = Path(__file__).resolve().parents[1] / ('web/dist/client' if args.built else 'public')
    script = harness(directory)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=args.chromium, headless=True,
                                     args=['--proxy-server=http://127.0.0.1:1', '--disable-background-networking'])
        for width in (1280, 400):
            ctx = browser.new_context(viewport={'width': width, 'height': 840}, service_workers='block')
            ctx.route('**/*', lambda r: r.fulfill(content_type='text/html', body='<!doctype html><body>')
                      if r.request.url == 'https://community.test/' else r.abort())
            page = ctx.new_page()
            page.goto('https://community.test/')
            css = (directory / 'chat.css').read_text(encoding='utf-8')
            page.add_style_tag(content='\n'.join(line for line in css.splitlines() if not line.startswith('@import')))
            page.add_script_tag(content=script)
            page.evaluate('mobile => window.run(mobile)', width < 560)
            ctx.close()
            print('PASS chat source, width', width)
        browser.close()
