"""Run with Python + Playwright Chromium. All requests, including the external viewer, are intercepted."""
import argparse
from pathlib import Path
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

SITE = 'https://community.test/'
PROVIDER = 'https://drop.lafi.sh'
PAGE = """<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="/chat.css">
<body><script type="module">
import {socialCards} from '/social-preview.js'
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag)
  for(const [k,v] of Object.entries(attrs||{})) {
    if(k==='onclick') el.addEventListener('click',v)
    else if(v!==false) el.setAttribute(k,v===true?'':v)
  }
  el.append(...kids)
  return el
}
window.calls=[]
window.mode='normal'
const api=async (path,opts)=>{
  calls.push(path)
  const check=path.endsWith('&check=1')
  if(mode==='forbidden'||(mode==='revoked'&&!check)) throw Object.assign(Error(),{status:404})
  if(mode==='offline') throw Error()
  if(mode==='delayed'&&!check) await new Promise(resolve=>window.finish=resolve)
  if(check) return {file:mode==='staleCheck'?'otherFile':'sampleFile'}
  return {file:mode==='stale'?'otherFile':'sampleFile',token:'test-only'}
}
const body='https://drop.lafi.sh/f/sampleFile'
const cards=socialCards({id:123,body},{h,api,onRemoval:(_,cleanup)=>{window.cleanup=cleanup}})
document.body.append(...cards)
window.ready=true
</script>"""
FRAME = """<!doctype html><meta charset="utf-8"><body><p>External document</p><script>
window.received=[]
addEventListener('message',e=>{if(e.origin==='https://community.test') received.push(e.data)})
window.ask=(file='sampleFile',type='drop:need-token')=>parent.postMessage({type,file},'https://community.test')
window.ready=true
</script>"""


def exercise(browser, root, mobile):
    ctx = browser.new_context(viewport={'width': 375 if mobile else 1280, 'height': 800},
                              is_mobile=mobile, has_touch=mobile, service_workers='block')
    embeds, errors = [], []

    def respond(route):
        url = urlsplit(route.request.url)
        if route.request.url == SITE:
            return route.fulfill(content_type='text/html', body=PAGE)
        if url.netloc == 'community.test' and url.path in ('/social-preview.js', '/social-links.js', '/chat.css'):
            return route.fulfill(path=root / url.path[1:])
        if route.request.url == PROVIDER + '/embed/sampleFile?theme=light':
            embeds.append(route.request.headers.get('referer'))
            return route.fulfill(content_type='text/html', body=FRAME)
        return route.abort()

    ctx.route('**/*', respond)
    page = ctx.new_page()
    page.set_default_timeout(5000)
    page.on('pageerror', lambda exc: errors.append(str(exc)))
    page.goto(SITE)
    page.wait_for_function('window.ready')
    button = page.locator('.cm-drop button')
    fallback = page.locator('.cm-drop a')
    iframe = page.locator('.cm-drop iframe')
    status = page.locator('.cm-drop [role=status]')
    assert not embeds and not page.evaluate('calls')
    expect(fallback).to_have_attribute('rel', 'noopener noreferrer')
    expect(fallback).to_have_attribute('target', '_blank')
    expect(fallback).to_have_attribute('referrerpolicy', 'no-referrer')
    expect(fallback).to_have_attribute('href', PROVIDER + '/f/sampleFile')
    expect(fallback).to_contain_text('drop.lafi.sh')
    expect(iframe).to_have_count(0)
    for mode, text in [('offline', '暂不可用'), ('forbidden', '无权'), ('staleCheck', '无权'), ('offline', '无法确认')]:
        page.evaluate('m=>window.mode=m', mode)
        button.click()
        expect(status).to_contain_text(text)
        expect(iframe).to_have_count(0)
        assert fallback.is_visible() == (text == '暂不可用')
        assert not embeds

    def open_frame(mode):
        page.evaluate('m=>{window.mode=m;calls.length=0}', mode)
        button.click()
        expect(iframe).to_have_count(1)
        f = iframe.element_handle().content_frame()
        f.wait_for_function('window.ready')
        assert page.evaluate('calls') == [path + '&check=1']
        assert iframe.get_attribute('sandbox').split() == ['allow-scripts', 'allow-same-origin']
        assert iframe.get_attribute('allowfullscreen') is None
        assert iframe.get_attribute('allow') is None
        assert iframe.get_attribute('credentialless') is not None
        assert iframe.evaluate('element=>element.contentDocument===null')
        assert iframe.get_attribute('referrerpolicy') == 'no-referrer'
        assert not page.evaluate("document.body.innerText.includes('External document')")
        assert page.evaluate('document.documentElement.scrollWidth<=innerWidth')
        return f

    path = '/chat/messages/123/preview/drop?index=0&file=sampleFile'
    frame = open_frame('normal')
    page.evaluate("""() => {
      const data={type:'drop:need-token',file:'sampleFile'}
      const source=document.querySelector('iframe').contentWindow
      dispatchEvent(new MessageEvent('message',{data,source,origin:'https://other.test'}))
      dispatchEvent(new MessageEvent('message',{data,source:window,origin:'https://drop.lafi.sh'}))
      dispatchEvent(new MessageEvent('message',{data:{...data,file:'otherFile'},source,origin:'https://drop.lafi.sh'}))
    }""")
    assert page.evaluate('calls') == [path + '&check=1']
    frame.evaluate('ask();ask()')
    frame.wait_for_function('received.length===1')
    assert page.evaluate('calls') == [path + '&check=1', path]
    assert frame.evaluate('received[0]') == {'type': 'drop:token', 'file': 'sampleFile', 'token': 'test-only'}
    button.click()
    expect(iframe).to_have_count(0)
    for mode in ['revoked', 'stale']:
        frame = open_frame(mode)
        frame.evaluate('ask()')
        expect(status).to_contain_text('无权')
        expect(iframe).to_have_count(0)
    frame = open_frame('delayed')
    frame.evaluate('ask()')
    page.wait_for_function('window.finish !== undefined')
    button.click()
    page.evaluate('finish()')
    expect(iframe).to_have_count(0)
    frame = open_frame('normal')
    frame.evaluate("ask('sampleFile','drop:login')")
    expect(status).to_contain_text('登录')
    expect(fallback).to_be_visible()
    expect(iframe).to_have_count(0)
    assert page.url == SITE and all(ref is None for ref in embeds)
    page.evaluate('delete window.finish')
    frame = open_frame('delayed')
    frame.evaluate('ask()')
    page.wait_for_function('window.finish !== undefined')
    page.evaluate("""() => {
      const card=document.querySelector('.cm-drop')
      card.remove()
      cleanup()
      document.body.append(card)
      finish()
    }""")
    expect(iframe).to_have_count(0)
    expect(button).to_have_attribute('aria-expanded', 'false')
    page.reload()
    page.wait_for_function('window.ready')
    assert not page.evaluate('calls') and not errors, errors
    ctx.close()
    print('PASS drop card', 'mobile' if mobile else 'desktop')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--chromium')
    parser.add_argument('--built', action='store_true')
    args = parser.parse_args()
    directory = Path(__file__).resolve().parents[1] / ('web/dist/client' if args.built else 'public')
    with sync_playwright() as pw:
        chrome = pw.chromium.launch(executable_path=args.chromium, headless=True,
                                    args=['--proxy-server=http://127.0.0.1:1', '--disable-background-networking'])
        for mobile in (False, True):
            exercise(chrome, directory, mobile)
        chrome.close()
