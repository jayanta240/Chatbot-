(function(){
 if(window.ChatbotWidgetLoaded)return;window.ChatbotWidgetLoaded=true;
 var script=document.currentScript, title=(script&&script.dataset.title)||"Shopping assistant";
 var customerToken=localStorage.getItem("demo_customer_token")||"",sessionKey=customerToken?"demo_customer_chat_session":"demo_guest_chat_session",sessionId=localStorage.getItem(sessionKey)||("chat-"+Date.now()+"-"+Math.random().toString(36).slice(2));localStorage.setItem(sessionKey,sessionId);
 var button=document.createElement("button");button.type="button";button.textContent="Chat";button.setAttribute("aria-label","Open shopping assistant");
 button.style.cssText="position:fixed;right:24px;bottom:24px;z-index:99999;border:0;border-radius:999px;padding:15px 22px;background:#245bd7;color:#fff;font:600 14px system-ui;cursor:pointer;box-shadow:0 8px 24px #14264a44";
 var panel=document.createElement("section");panel.setAttribute("aria-label",title);panel.style.cssText="display:none;position:fixed;right:24px;bottom:88px;width:min(390px,calc(100vw - 28px));height:min(570px,calc(100vh - 115px));background:#fff;border:1px solid #dce4f0;border-radius:18px;z-index:99998;box-shadow:0 18px 60px #12244833;overflow:hidden;font:14px system-ui;flex-direction:column";
 var header=document.createElement("header");header.style.cssText="display:flex;align-items:center;justify-content:space-between;padding:16px 18px;background:#10264d;color:white;font-weight:700";
 var heading=document.createElement("div");heading.textContent=title;var sub=document.createElement("small");sub.textContent="Live store catalogue";sub.style.cssText="display:block;margin-top:4px;color:#c6d5ef;font-size:11px";heading.appendChild(sub);
 var close=document.createElement("button");close.type="button";close.textContent="×";close.setAttribute("aria-label","Close chat");close.style.cssText="border:0;border-radius:50%;width:30px;height:30px;background:#ffffff22;color:white;font-size:22px;cursor:pointer";header.append(heading,close);
 var thread=document.createElement("div");thread.style.cssText="flex:1;overflow:auto;padding:14px;background:#f7f9fc;display:flex;flex-direction:column;gap:10px";
 var composer=document.createElement("form");composer.style.cssText="display:flex;gap:8px;padding:11px;border-top:1px solid #e6ebf2";
 var input=document.createElement("input");input.type="text";input.placeholder="Ask about products, prices or stock…";input.setAttribute("aria-label","Your message");input.style.cssText="flex:1;min-width:0;border:1px solid #d9e2ef;border-radius:9px;padding:11px;font:13px system-ui";
 var send=document.createElement("button");send.type="submit";send.textContent="Send";send.style.cssText="border:0;border-radius:9px;padding:0 14px;background:#245bd7;color:white;font-weight:700;cursor:pointer";composer.append(input,send);
 var status=document.createElement("div");status.style.cssText="padding:0 12px;color:#a33b3b;font-size:12px";
 function appendInline(parent,text,products){
  var re=/\*\*([\s\S]+?)\*\*|\[([^\]]+)\]\(product:([^\)]+)\)/g,last=0,match;
  while((match=re.exec(text))){
   if(match.index>last)parent.appendChild(document.createTextNode(text.slice(last,match.index)));
   if(match[1]!==undefined){var strong=document.createElement("strong");strong.textContent=match[1];parent.appendChild(strong);}
   else{var id=match[3].trim(),name=match[2],p=(products||[]).find(function(x){return String(x.product_id)===id;})||(products||[]).find(function(x){return String(x.name||"").trim().toLowerCase()===name.trim().toLowerCase();});var link=document.createElement("a");link.href=p?"/?product="+encodeURIComponent(p.product_id):"#";link.textContent=name;link.style.cssText="color:#245dcc;font-weight:700;text-decoration:underline;text-underline-offset:3px";if(!p)link.addEventListener("click",function(e){e.preventDefault();});parent.appendChild(link);}
   last=re.lastIndex;
  }
  if(last<text.length)parent.appendChild(document.createTextNode(text.slice(last)));
 }
 function renderAnswer(el,text,products){
  el.replaceChildren();var lines=String(text||"").replace(/\r/g,"").split("\n"),list=null;
  function flush(){if(list){el.appendChild(list);list=null;}}
  lines.forEach(function(raw){
   var line=raw.trim();if(!line){flush();return;}
   var h=line.match(/^(#{1,3})\s+(.+)$/);
   if(h){flush();var heading=document.createElement("h3");appendInline(heading,h[2],products);el.appendChild(heading);return;}
   if(/^[-*•]\s+/.test(line)){if(!list){list=document.createElement("ul");}var li=document.createElement("li");appendInline(li,line.replace(/^[-*•]\s+/,""),products);list.appendChild(li);return;}
   if(/^\s*\|?[-:| ]+\|?\s*$/.test(line)){flush();return;}
   flush();var p=document.createElement("p");appendInline(p,line,products);el.appendChild(p);
  });flush();
 }
 function bubble(role,text,products){var el=document.createElement("div");el.style.cssText="align-self:"+(role==="user"?"flex-end":"flex-start")+";max-width:92%;white-space:normal;overflow-wrap:anywhere;line-height:1.65;padding:13px 15px;border-radius:15px;background:"+(role==="user"?"#245bd7":"#fff")+";color:"+(role==="user"?"#fff":"#263449")+";border:"+(role==="user"?"0":"1px solid #e4eaf2")+";font:14px/1.65 system-ui,-apple-system,Segoe UI,sans-serif;box-shadow:"+(role==="user"?"none":"0 1px 3px #14264a0a");if(role==="assistant"){el.style.minWidth="0";renderAnswer(el,text,products||[]);}else el.textContent=text;thread.appendChild(el);thread.scrollTop=thread.scrollHeight;return el;}
 function productCards(parent,products){if(!products||!products.length)return;var wrap=document.createElement("div");wrap.style.cssText="display:grid;gap:7px;margin-top:9px";products.slice(0,4).forEach(function(p){var card=document.createElement("div");card.style.cssText="padding:9px;border:1px solid #e0e7f1;border-radius:9px;background:#f4f7fc;color:#34445d;font-size:12px";var name=document.createElement("b");name.textContent=p.name||"Product";var info=document.createElement("div");var price=typeof p.price==="number"?"₹"+p.price.toLocaleString("en-IN"):String(p.price||"Price unavailable");info.textContent=price+" · "+((Number(p.stock_quantity)||0)>0?String(p.stock_quantity)+" in stock":"Stock unavailable");info.style.cssText="margin-top:4px;color:#64748b;font-size:11px";card.append(name,info);wrap.appendChild(card);});parent.appendChild(wrap);}
 bubble("assistant","Hello! I'm your shopping assistant. Tell me what you're looking for, your budget, or what you'd like to compare.");
 async function submit(event){event.preventDefault();var message=input.value.trim();if(!message||send.disabled)return;input.value="";status.textContent="";bubble("user",message);send.disabled=true;send.textContent="…";var loading=bubble("assistant","Checking the live catalogue…");try{var headers={"Content-Type":"application/json"};if(customerToken)headers.Authorization="Bearer "+customerToken;var response=await fetch("/api/v1/chat/message",{method:"POST",headers:headers,body:JSON.stringify({session_id:sessionId,message:message})});var data=await response.json();if(!response.ok)throw new Error(data.error==="assistant_not_configured"?"The assistant is not configured yet. Please contact the store.":data.error==="assistant_provider_error"?"The AI service could not respond. Please try again shortly.":data.error||"Unable to get a response.");renderAnswer(loading,data.data.answer||"I could not prepare a response.",data.data.products||[]);productCards(loading,data.data.products);}catch(error){loading.textContent="Sorry, I couldn't connect right now. Please try again.";status.textContent=error.message||"Connection error";}finally{send.disabled=false;send.textContent="Send";thread.scrollTop=thread.scrollHeight;}}
 composer.addEventListener("submit",submit);close.onclick=function(){panel.style.display="none"};button.onclick=function(){panel.style.display=panel.style.display==="none"?"flex":"none";if(panel.style.display==="flex")input.focus()};
 panel.append(header,thread,status,composer);document.body.append(panel,button);
})();