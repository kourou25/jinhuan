const id='[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}'
const getRoutes=new RegExp(`^/api/chat-bots/${id}/(?:status|gallery/(?:days|memes)|events/${id}/(?:media/[0-9]{1,2}|personas/-?[1-9][0-9]{0,15}/image))$`)
const postRoutes=new RegExp(`^/api/chat-bots/${id}/(?:messages|uploads)$`)

// These routes authenticate against the robot credential rather than a browser session.
export function isChatBotProtocol(method:string,path:string) {
  return method==='GET'&&getRoutes.test(path)||method==='POST'&&postRoutes.test(path)
}
