"use client";
import {useCallback,useEffect,useState,type ReactNode} from "react";
import {Check,Eye,EyeOff,Plus,RefreshCw,Send,Mail,Server,Workflow} from "lucide-react";
import {authorizedFetch} from "./auth-session";
import {Button,IconButton} from "./ui";

type Provider={id:string;name:string;provider:"smtp"|"resend";enabled:boolean;isDefault:boolean;configured:boolean;fromName:string;fromEmail:string;replyTo:string;host:string;port:number;tls:"tls"|"starttls";username:string;secret:string};
type Props={token:string;accounts?:Array<{id:string;name:string;platform:string}>;onToken:(token:string)=>void;onToast:(message:string)=>void;children?:ReactNode;request?:typeof authorizedFetch};
export function EmailProviderSettings({token,accounts=[],onToken,onToast,children,request:fetcher=authorizedFetch}:Props){
  const [providers,setProviders]=useState<Provider[]>([]),[selected,setSelected]=useState(""),[bindings,setBindings]=useState<Record<string,string>>({}),[savedBindings,setSavedBindings]=useState<Record<string,string>>({});
  const [savedProviders,setSavedProviders]=useState<Provider[]>([]);
  const [view,setView]=useState("providers");
  const [loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(""),[recipient,setRecipient]=useState(""),[visible,setVisible]=useState(false);
  const request=useCallback(async(path:string,init?:RequestInit)=>{
    const result=await fetcher(path,token,init);
    if(result.token!==token)onToken(result.token);
    const body=await result.response.json();
    if(!result.response.ok)throw new Error(body.message||body.error||`HTTP ${result.response.status}`);
    return body;
  },[token,onToken,fetcher]);
  const load=useCallback(()=>request("/api/v1/admin/email-providers").then(body=>{
      const next:Provider[]=body.data.map((item:Provider)=>({...item,secret:""}));
      const mapping=Object.fromEntries(body.bindings.map((item:{account_id:string;provider_id:string})=>[item.account_id,item.provider_id]));
      setProviders(next);setSavedProviders(next);setBindings(mapping);setSavedBindings(mapping);
      setSelected(value=>next.some(item=>item.id===value)?value:next[0]?.id||"");setError("");
  }).catch(reason=>{setError(reason instanceof Error?reason.message:"邮件 Provider 加载失败");}).finally(()=>{setLoading(false);}),[request]);
  useEffect(()=>{void load();},[load]);
  function refresh(){setLoading(true);void load();}
  const current=providers.find(item=>item.id===selected);
  function change(patch:Partial<Provider>){setProviders(items=>items.map(item=>item.id===selected?{...item,...patch}:item));}
  function add(provider:Provider["provider"]){
    const item:Provider={id:crypto.randomUUID(),name:provider==="smtp"?"新增 SMTP":"新增 Resend",provider,enabled:true,isDefault:false,configured:false,fromName:"",fromEmail:"",replyTo:"",host:"",port:587,tls:"starttls",username:"",secret:""};
    setProviders(items=>[...items,item]);setSelected(item.id);setVisible(false);
  }
  async function save(event:React.FormEvent){
    event.preventDefault();if(!current)return;setBusy(true);setError("");
    try{
      await request(`/api/v1/admin/email-providers/${current.id}`,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({...current,secret:current.secret||undefined})});
      onToast("邮件 Provider 已保存");setLoading(true);await load();
    }catch(reason){setError(reason instanceof Error?reason.message:"保存失败");}finally{setBusy(false);}
  }
  async function test(){
    if(!current)return;setBusy(true);setError("");
    try{await request(`/api/v1/admin/email-providers/${current.id}/test`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({recipientEmail:recipient})});onToast("测试邮件已被 Provider 接受");}
    catch(reason){setError(reason instanceof Error?reason.message:"测试失败");}finally{setBusy(false);}
  }
  async function bind(accountId:string){
    setBusy(true);setError("");const providerId=bindings[accountId]||null;
    try{await request(`/api/v1/admin/email-provider-bindings/${accountId}`,{method:"PUT",headers:{"content-type":"application/json"},body:JSON.stringify({providerId})});setSavedBindings(items=>({...items,[accountId]:providerId||""}));onToast("渠道邮件 Provider 已保存");}
    catch(reason){setError(reason instanceof Error?reason.message:"渠道保存失败");}finally{setBusy(false);}
  }
  const defaultProvider=savedProviders.find(item=>item.isDefault&&item.enabled&&item.configured);
  const steps=[{id:"providers",icon:Server,title:"发信服务",detail:loading?"读取中":`${savedProviders.filter(item=>item.enabled&&item.configured).length} 个已启用`},{id:"channels",icon:Workflow,title:"渠道分配",detail:`${accounts.length} 个渠道`},...(children?[{id:"mailboxes",icon:Mail,title:"收件邮箱",detail:"按需连接"}]:[])];
  return <div className="settings-provider-section email-instance-settings rd-email-settings" aria-busy={loading||busy}>
    <header className="rd-email-heading"><div><h2>邮件配置</h2><p>发信服务负责发送邮件，渠道决定使用哪个服务；接收客户来信时，再连接收件邮箱。</p></div><IconButton label="刷新发信服务" icon={RefreshCw} disabled={loading||busy} onClick={refresh}/></header>
    <div className="rd-email-default"><span>当前工作区默认</span><strong>{loading?"读取中…":defaultProvider?.name||"未设置默认发信服务"}</strong>{defaultProvider&&<span>{defaultProvider.fromName} &lt;{defaultProvider.fromEmail}&gt;</span>}</div>
    <nav className="rd-email-steps" aria-label="邮件配置步骤">{steps.map((step,index)=><button key={step.id} type="button" aria-pressed={view===step.id} disabled={busy} onClick={()=>setView(step.id)}><step.icon size={19} aria-hidden="true"/><span><strong>{index+1}. {step.title}</strong><small>{step.detail}</small></span></button>)}</nav>
    {error&&<p className="login-error" role="alert">{error}</p>}
    {loading?<p role="status">正在读取邮件 Provider…</p>:<div hidden={view!=="providers"}>
      <div className="settings-section-head"><div><h2>1. 发信服务</h2><p className="rd-email-description">SMTP 使用邮箱服务商的服务器和应用密码，Resend 使用 API Key。默认服务供未单独指定服务的渠道使用。</p></div><div className="email-instance-toolbar"><Button icon={Plus} disabled={busy} onClick={()=>add("smtp")}>新增 SMTP</Button><Button icon={Plus} disabled={busy} onClick={()=>add("resend")}>新增 Resend</Button></div></div>
      {!providers.length&&<div className="rd-email-empty"><Server size={24} aria-hidden="true"/><strong>尚未添加发信服务</strong><p>已有邮箱可添加 SMTP；使用 Resend 则添加 API 服务。</p></div>}
      <div className="provider-settings-layout"><nav className="provider-list" aria-label="邮件 Provider">{providers.map(item=><button key={item.id} disabled={busy} className={selected===item.id?"active":""} onClick={()=>{setSelected(item.id);setVisible(false);}}><span><b>{item.name}</b><small>{item.provider==="smtp"?"SMTP":"Resend"} · {item.fromEmail||"未设置发件邮箱"}</small></span><em className={item.enabled?"enabled":""}>{!item.configured?"待保存":item.isDefault?"默认":item.enabled?"已启用":"已停用"}</em></button>)}</nav>
      {current&&<form className="provider-form" onSubmit={save}><fieldset disabled={busy} className="email-instance-fieldset"><header><h2>{current.provider==="smtp"?"SMTP":"Resend API"}</h2><label className="provider-toggle"><input type="checkbox" checked={current.enabled} onChange={event=>change({enabled:event.target.checked,...(!event.target.checked?{isDefault:false}:{})})}/><span>启用</span></label></header>
        <label>配置名称<input required maxLength={120} value={current.name} onChange={event=>change({name:event.target.value})}/></label>
        <label className="provider-toggle"><input type="checkbox" disabled={!current.enabled} checked={current.isDefault} onChange={event=>change({isDefault:event.target.checked})}/><span>设为工作区默认发信服务</span></label>
        <div className="provider-form-grid"><label>发件人名称<input required maxLength={120} value={current.fromName} onChange={event=>change({fromName:event.target.value})}/></label><label>发件人邮箱<input required type="email" maxLength={254} value={current.fromEmail} onChange={event=>change({fromEmail:event.target.value})}/></label></div>
        <label>Reply-To（客户回复地址，可选）<input type="email" value={current.replyTo} onChange={event=>change({replyTo:event.target.value})}/></label>
        {current.provider==="smtp"&&<><div className="provider-form-grid"><label>SMTP Host<input required value={current.host} onChange={event=>change({host:event.target.value})}/></label><label>端口<input required type="number" min={1} max={65535} value={current.port} onChange={event=>change({port:Number(event.target.value)})}/></label></div><div className="provider-form-grid"><label>TLS 模式<select value={current.tls} onChange={event=>change({tls:event.target.value as Provider["tls"]})}><option value="starttls">STARTTLS</option><option value="tls">直接 TLS</option></select></label><label>用户名<input value={current.username} onChange={event=>change({username:event.target.value})}/></label></div></>}
        <label>{current.provider==="smtp"?"SMTP 密码 / 应用密码":"Resend API Key"}<span className="email-instance-secret"><input type={visible?"text":"password"} autoComplete="new-password" required={current.enabled&&!current.configured} value={current.secret} placeholder={current.configured?"已配置；留空保持不变":"请输入密钥"} onChange={event=>change({secret:event.target.value})}/><button type="button" className="secondary-action" title={visible?"隐藏密钥":"显示密钥"} aria-label={visible?"隐藏密钥":"显示密钥"} onClick={()=>setVisible(value=>!value)}>{visible?<EyeOff size={16}/>:<Eye size={16}/>}</button></span></label>
        <div className="email-instance-toolbar"><Button type="submit" variant="primary" icon={Check} disabled={busy}>保存配置</Button></div>
        <div className="rd-email-test"><label>测试收件邮箱<input aria-label="测试收件邮箱" type="email" value={recipient} onChange={event=>setRecipient(event.target.value)} placeholder="test@example.com"/></label><Button icon={Send} disabled={!current.configured||!recipient.trim()} onClick={()=>void test()}>发送测试邮件</Button><small>使用已保存的配置发送。</small></div>
      </fieldset></form>}
      </div>
    </div>}
    <section hidden={view!=="channels"||loading} className="email-channel-bindings">
      <h2>2. 渠道分配</h2><p className="rd-email-description">每个渠道可跟随工作区默认，也可单独指定发信服务。指定的服务不可用时，该渠道将停止发信。</p>
      {!accounts.length&&<p className="rd-email-empty">暂无可分配的渠道。</p>}
      {accounts.map(account=>{
        const savedId=savedBindings[account.id];
        const effective=savedId?savedProviders.find(item=>item.id===savedId):defaultProvider;
        const unavailable=savedId&&(!effective?.enabled||!effective?.configured);
        const dirty=(bindings[account.id]||"")!==(savedId||"");
        return <div className="email-channel-binding" key={account.id}><label htmlFor={`email-provider-${account.id}`}><b>{account.name}</b><small>{account.platform==="livechat"?"Live Chat":account.platform==="whatsapp"?"WhatsApp":account.platform}</small></label><div className="rd-email-binding-choice"><select id={`email-provider-${account.id}`} disabled={busy} value={bindings[account.id]||""} onChange={event=>setBindings(items=>({...items,[account.id]:event.target.value}))}><option value="">跟随工作区默认{defaultProvider?` · ${defaultProvider.name}`:"（未设置）"}</option>{savedId&&!savedProviders.some(item=>item.id===savedId)&&<option value={savedId} disabled>原指定服务不可用</option>}{savedProviders.map(item=><option key={item.id} value={item.id} disabled={!item.enabled||!item.configured}>{item.name} ({item.provider}){!item.enabled?" · 已停用":""}</option>)}</select><small className={unavailable?"rd-email-warning":""}>{unavailable?"当前生效：指定服务不可用，无法发信":effective?`当前生效：${effective.name} · ${effective.fromEmail}`:"当前未使用 Provider；会话邮件可使用邮箱自身 SMTP / OAuth（如已配置）"}{dirty&&<strong> · 选择尚未保存</strong>}</small></div><Button icon={Check} disabled={busy||!dirty} onClick={()=>void bind(account.id)}>保存</Button></div>;
      })}
    </section>
    {children&&<div hidden={view!=="mailboxes"}>{children}</div>}
  </div>;
}
