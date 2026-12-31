import React, { FormEvent, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LayoutDashboard, MessageSquare, Users, Package, BrainCircuit, Settings, ChartNoAxesCombined, Search, ArrowRight, ShoppingCart, SlidersHorizontal, ChevronLeft, ChevronRight, RefreshCw, X, Menu } from 'lucide-react';
import './style.css';

type Product = {
  product_id: string; sku?: string; name: string; title?: string; slug?: string;
  category_id?: string; category?: string; brand?: string; description?: string;
  price: number; compare_at_price?: number; currency?: string; stock_quantity?: number;
  availability?: string; featured?: boolean; variants?: {name:string;options:string[]}[];
  specifications?: Record<string,any>; image_url?: string; images?: string[]; source_data?: {marketplace?:string;source_url?:string;price_checked_at?:string;price_note?:string};
};
type ApiResponse = { data: Product[]; pagination: {page:number;limit:number;total:number;totalPages:number} };
type CartItem = Product & { quantity:number };
type CartResponse = { data:{ cart_id:string; items:CartItem[] } };
const discountPct = (p:Product) => p.compare_at_price && p.compare_at_price > p.price ? Math.round((1 - p.price / p.compare_at_price) * 100) : 0;
const money = (value:number, currency='INR') => new Intl.NumberFormat('en-IN',{style:'currency',currency,maximumFractionDigits:0}).format(value || 0);
const categoryIcon:Record<string,string> = {electronics:'▣', fashion:'✦', home:'⌂', books:'▤', beauty:'✿', sports:'⚽', grocery:'◉'};
const specLabel=(key:string)=>key.replaceAll('_',' ');
const specValue=(value:any)=>Array.isArray(value)?value.join(', '):typeof value==='object'&&value!==null?JSON.stringify(value):String(value??'—');

function ChatInline({text,products,onProductClick}:{text:string;products:any[];onProductClick:(p:any)=>void}) {
  const render=(value:string,depth=0):React.ReactNode[]=>{
    if(depth>5)return [value.replace(/\*\*/g,"").replace(/\*/g,"")];
    const out:React.ReactNode[]=[];let pos=0;
    while(pos<value.length){
      const open=value.indexOf("[",pos);
      const bold=value.indexOf("**",pos);
      let next=value.length;let kind="";
      if(open>=0&&open<next){next=open;kind="link";}
      if(bold>=0&&bold<next){next=bold;kind="bold";}
      if(next>pos)out.push(value.slice(pos,next));
      if(next===value.length)break;
      if(kind==="bold"){
        const close=value.indexOf("**",next+2);
        if(close>=0){out.push(<strong key={"b"+next}>{render(value.slice(next+2,close),depth+1)}</strong>);pos=close+2;continue;}
        out.push("**");pos=next+2;continue;
      }
      const bracket=value.indexOf("]",next+1);
      if(bracket>=0){
        let after=bracket+1;while(after<value.length&&/\s/.test(value[after]))after++;
        if(value[after]==="\\")after++;if(value.slice(after,after+9)==="(product:"){
          const close=value.indexOf(")",after+9);
          if(close>=0){
            const label=value.slice(next+1,bracket);
            const id=value.slice(after+9,close).trim();
            const normalize=(s:string)=>s.toLowerCase().replace(/[^a-z0-9]+/g," ").trim();
            const product=products.find(p=>String(p.product_id)===id)||products.find(p=>normalize(String(p.name||p.title||""))===normalize(label));
            out.push(product?<button type="button" className="chatInlineProductLink" key={"p"+next} onClick={()=>onProductClick(product)}>{render(label,depth+1)} <span aria-hidden="true">↗</span></button>:<strong key={"f"+next}>{render(label,depth+1)}</strong>);
            pos=close+1;continue;
          }
        }
      }
      out.push("[");pos=next+1;
    }
    return out;
  };
  return <>{render(text).map((node,i)=><React.Fragment key={i}>{node}</React.Fragment>)}</>;
}
function ChatAnswer({content,products,onProductClick}:{content:string;products:any[];onProductClick:(p:any)=>void}) {
  const lines=content.replace(/\r/g,"").split("\n");
  const blocks:React.ReactNode[]=[];let list:string[]=[];
  const inline=(value:string)=><ChatInline text={value} products={products} onProductClick={onProductClick}/>;
  const flush=()=>{if(list.length){blocks.push(<ul key={"list"+blocks.length}>{list.map((item,i)=><li key={i}>{inline(item)}</li>)}</ul>);list=[];}};
  lines.forEach((raw,index)=>{
    const line=raw.trim();
    if(!line){flush();return;}
    let headingLevel=0;while(headingLevel<line.length&&line[headingLevel]==="#")headingLevel++;
    if(headingLevel>0&&line[headingLevel]===" "){
      flush();blocks.push(<h4 key={index}>{inline(line.slice(headingLevel+1).trim())}</h4>);return;
    }
    if(line==="---"||line==="***"){flush();return;}
    if((line.match(/\|/g)||[]).length>=2){flush();return;}
    if(line.startsWith("- ")||line.startsWith("* ")||line.startsWith("• ")){
      list.push(line.slice(2).trim());return;
    }
    flush();
    blocks.push(<p key={index}>{inline(line)}</p>);
  });
  flush();
  return <div className="chatAnswer">{blocks}</div>;
}

function Store() {
  const [products,setProducts]=useState<Product[]>([]);
  const [total,setTotal]=useState(0);
  const [page,setPage]=useState(1);
  const [pages,setPages]=useState(1);
  const [query,setQuery]=useState('');
  const [search,setSearch]=useState('');
  const [category,setCategory]=useState('');
  const [sort,setSort]=useState('featured');
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState('');
  const [selected,setSelected]=useState<Product|null>(null);
  const [cartId]=useState(()=>{let id=localStorage.getItem('demo_cart_id');if(!id){id=globalThis.crypto?.randomUUID?.()||('cart-'+Date.now()+'-'+Math.random().toString(36).slice(2));localStorage.setItem('demo_cart_id',id);}return id;});
  const [cartItems,setCartItems]=useState<CartItem[]>([]);
  const [cartOpen,setCartOpen]=useState(false);
  const [cartBusy,setCartBusy]=useState(false);
  const [cartError,setCartError]=useState('');
  const cartCount=cartItems.reduce((sum,item)=>sum+item.quantity,0);
  const cartTotal=cartItems.reduce((sum,item)=>sum+item.price*item.quantity,0);
  const [mobileMenu,setMobileMenu]=useState(false);
  const [token,setToken]=useState(()=>localStorage.getItem('demo_customer_token')||'');
  const [customer,setCustomer]=useState<any>(null),[accountOpen,setAccountOpen]=useState(false),[authMode,setAuthMode]=useState<'login'|'register'>('login'),[authMessage,setAuthMessage]=useState(''),[authBusy,setAuthBusy]=useState(false);
  const [checkoutOpen,setCheckoutOpen]=useState(false),[checkoutBusy,setCheckoutBusy]=useState(false),[checkoutMessage,setCheckoutMessage]=useState('');
  const [history,setHistory]=useState<any[]>([]),[historyOpen,setHistoryOpen]=useState(false),[addresses,setAddresses]=useState<any[]>([]),[addressId,setAddressId]=useState(''),[saveAddress,setSaveAddress]=useState(false);
  const [ship,setShip]=useState({full_name:'',email:'',phone:'',line1:'',line2:'',city:'',state:'',postal_code:'',country:'India'});
  const [chatOpen,setChatOpen]=useState(false),[chatInput,setChatInput]=useState(""),[chatBusy,setChatBusy]=useState(false),[chatError,setChatError]=useState("");
  const [chatMessages,setChatMessages]=useState<{role:'user'|'assistant';content:string;products?:any[]}[]>([{role:'assistant',content:"Hi! I'm your DemoStore shopping assistant. Tell me what you're looking for, your budget, or what you'd like to compare."}]);
  const [chatSession,setChatSession]=useState(()=>localStorage.getItem(localStorage.getItem('demo_customer_token')?'demo_customer_chat_session':'demo_guest_chat_session')||'');
  const [chatConversations,setChatConversations]=useState<any[]>([]);
  const [chatHistoryOpen,setChatHistoryOpen]=useState(false);
  async function loadChatConversations(){if(!token)return;try{const r=await fetch('/api/v1/chat/conversations',{headers:{Authorization:'Bearer '+token}});if(!r.ok)throw new Error();const j=await r.json();setChatConversations(j.data||[]);}catch{setChatError('Could not load your conversations.');}}
  async function startNewChat(){if(!token){const id=globalThis.crypto?.randomUUID?.()||('guest-'+Date.now());setChatSession(id);localStorage.setItem('demo_guest_chat_session',id);setChatMessages([{role:'assistant',content:"Hi! I'm your DemoStore shopping assistant. Tell me what you're looking for, your budget, or what you'd like to compare."}]);setChatHistoryOpen(false);return;}try{let currentCustomer=customer;if(!currentCustomer){const me=await fetch('/api/v1/customers/me',{headers:{Authorization:'Bearer '+token}});const mj=await me.json();if(!me.ok)throw new Error(mj.error||'Please sign in again');currentCustomer=mj.data;setCustomer(currentCustomer);}const r=await fetch('/api/v1/chat/conversations',{method:'POST',headers:{Authorization:'Bearer '+token}});const j=await r.json();if(!r.ok)throw new Error(j.error||'Could not create conversation');setChatSession(j.data.session_id);localStorage.setItem('demo_customer_chat_session_'+currentCustomer.customer_id,j.data.session_id);setChatMessages([{role:'assistant',content:"Hi! I'm your DemoStore shopping assistant. Tell me what you're looking for, your budget, or what you'd like to compare."}]);setChatHistoryOpen(false);await loadChatConversations();}catch(e){setChatError(e instanceof Error?e.message:'Could not create conversation.');}}
  async function openChatConversation(id:string){if(!token)return;try{const r=await fetch('/api/v1/chat/sessions/'+encodeURIComponent(id)+'/messages',{headers:{Authorization:'Bearer '+token}});const j=await r.json();if(!r.ok)throw new Error(j.error||'Could not open conversation');setChatSession(id);if(customer?.customer_id)localStorage.setItem('demo_customer_chat_session_'+customer.customer_id,id);setChatMessages((j.data||[]).map((m:any)=>({role:m.role,content:m.content,products:m.products||[]})));setChatHistoryOpen(false);}catch(e){setChatError(e instanceof Error?e.message:'Could not open conversation.');}}
  useEffect(()=>{setChatSession(customer?.customer_id?(localStorage.getItem('demo_customer_chat_session_'+customer.customer_id)||''):(localStorage.getItem('demo_guest_chat_session')||''));if(token&&chatOpen)loadChatConversations();},[token,chatOpen,customer?.customer_id]);
  async function sendChat(e?:FormEvent){e?.preventDefault();const message=chatInput.trim();if(!message||chatBusy)return;setChatInput("");setChatError("");setChatMessages(v=>[...v,{role:'user',content:message}]);setChatBusy(true);try{const headers:Record<string,string>={'Content-Type':'application/json'};if(token)headers.Authorization='Bearer '+token;const response=await fetch('/api/v1/chat/message',{method:'POST',headers,body:JSON.stringify({session_id:chatSession||undefined,message})});const result=await response.json();if(!response.ok)throw new Error(result.error||'Assistant is unavailable');if(result.data.session_id){setChatSession(result.data.session_id);localStorage.setItem(token&&customer?.customer_id?'demo_customer_chat_session_'+customer.customer_id:'demo_guest_chat_session',result.data.session_id);}setChatMessages(v=>[...v,{role:'assistant',content:result.data.answer,products:result.data.products||[]}]);if(token)loadChatConversations();}catch(error){setChatError(error instanceof Error?error.message:'Could not send message. Please try again.');}finally{setChatBusy(false);}}

  useEffect(()=>{const productId=new URLSearchParams(window.location.search).get('product');if(!productId)return;let cancelled=false;fetch('/api/v1/products/'+encodeURIComponent(productId)).then(r=>r.ok?r.json():Promise.reject(new Error('Product not found'))).then(j=>{if(!cancelled&&j.data)setSelected(j.data);}).catch(()=>{if(!cancelled)setChatError('This product could not be opened.');});return()=>{cancelled=true;};},[]);
  useEffect(()=>{if(token)fetch('/api/v1/customers/me',{headers:{Authorization:'Bearer '+token}}).then(r=>r.ok?r.json():Promise.reject()).then(d=>setCustomer(d.data)).catch(()=>{localStorage.removeItem('demo_customer_token');setToken('');});},[token]);
  useEffect(()=>{if(token&&checkoutOpen)fetch('/api/v1/customers/addresses',{headers:{Authorization:'Bearer '+token}}).then(r=>r.ok?r.json():Promise.reject()).then(d=>setAddresses(d.data||[])).catch(()=>{});},[token,checkoutOpen]);
  const limit=24;

  useEffect(()=>{
    const timer=window.setTimeout(()=>{setPage(1);setSearch(query.trim());},300);
    return()=>window.clearTimeout(timer);
  },[query]);

  useEffect(()=>{
    const controller=new AbortController();
    async function load(){
      setLoading(true);setError('');
      const params=new URLSearchParams({page:String(page),limit:String(limit),sort});
      if(search)params.set('q',search);
      if(category)params.set('category',category);
      try{
        const response=await fetch('/api/v1/products?'+params.toString(),{signal:controller.signal});
        if(!response.ok)throw new Error('Products could not be loaded (HTTP '+response.status+').');
        const result:ApiResponse=await response.json();
        setProducts(Array.isArray(result.data)?result.data:[]);
        setTotal(result.pagination?.total??0);
        setPages(Math.max(1,result.pagination?.totalPages??1));
      }catch(e){
        if(!controller.signal.aborted){setError(e instanceof Error?e.message:'Unable to load products.');setProducts([]);}
      }finally{if(!controller.signal.aborted)setLoading(false);}
    }
    load();return()=>controller.abort();
  },[page,search,category,sort]);

  const [categoryOptions,setCategoryOptions]=useState<string[]>([]);
  useEffect(()=>{fetch('/api/v1/categories').then(r=>r.ok?r.json():Promise.reject()).then(result=>setCategoryOptions((result.data||[]).map((c:any)=>String(c.name||c.category||'')).filter(Boolean))).catch(()=>{});},[]);
  useEffect(()=>{fetch('/api/v1/cart/'+encodeURIComponent(cartId)).then(r=>r.ok?r.json():Promise.reject()).then((result:CartResponse)=>setCartItems(Array.isArray(result.data?.items)?result.data.items:[])).catch(()=>setCartError('Could not load your saved cart.'));},[cartId]);
  const categories=useMemo(()=>categoryOptions.length?categoryOptions:Array.from(new Set(products.map(p=>p.category_id||p.category).filter(Boolean))) as string[],[products,categoryOptions]);
  function submitSearch(e:FormEvent){e.preventDefault();setPage(1);setSearch(query.trim());}
  async function addToCart(product:Product){
    setCartBusy(true);setCartError('');
    try{const response=await fetch('/api/v1/cart/'+encodeURIComponent(cartId)+'/items',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({product_id:product.product_id,quantity:1})});const result=await response.json();if(!response.ok)throw new Error(result.error==='insufficient_stock'?'Not enough stock available.':'Could not update cart.');setCartItems(result.data.items||[]);setCartOpen(true);}
    catch(e){setCartError(e instanceof Error?e.message:'Could not update cart.');}
    finally{setCartBusy(false);}
  }
  async function changeQuantity(item:CartItem,quantity:number){
    if(quantity<1){await removeFromCart(item.product_id);return;}
    setCartBusy(true);setCartError('');
    try{const response=await fetch('/api/v1/cart/'+encodeURIComponent(cartId)+'/items/'+encodeURIComponent(item.product_id),{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({quantity})});const result=await response.json();if(!response.ok)throw new Error(result.error==='insufficient_stock'?'Requested quantity exceeds available stock.':'Could not update quantity.');setCartItems(result.data.items||[]);}
    catch(e){setCartError(e instanceof Error?e.message:'Could not update quantity.');}
    finally{setCartBusy(false);}
  }
  async function removeFromCart(productId:string){
    setCartBusy(true);setCartError('');
    try{const response=await fetch('/api/v1/cart/'+encodeURIComponent(cartId)+'/items/'+encodeURIComponent(productId),{method:'DELETE'});const result=await response.json();if(!response.ok)throw new Error('Could not remove item.');setCartItems(result.data.items||[]);}
    catch(e){setCartError(e instanceof Error?e.message:'Could not remove item.');}
    finally{setCartBusy(false);}
  }

  async function authSubmit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setAuthBusy(true);setAuthMessage("");
    const payload=Object.fromEntries(new FormData(e.currentTarget).entries());
    try{
      const response=await fetch('/api/v1/customers/'+(authMode==='register'?'register':'login'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      const result=await response.json();
      if(!response.ok)throw new Error(result.message||result.error||'Authentication failed');
      localStorage.setItem('demo_customer_token',result.data.token);
      setToken(result.data.token);setCustomer(result.data.customer);
      setShip(v=>({...v,full_name:result.data.customer.name}));
      setAccountOpen(false);setAuthMessage("");
    }catch(error){setAuthMessage(error instanceof Error?error.message:'Authentication failed');}
    finally{setAuthBusy(false);}
  }
  async function logout(){
    try{await fetch('/api/v1/customers/logout',{method:'POST',headers:{Authorization:'Bearer '+token}});}catch{}
    localStorage.removeItem('demo_customer_token');setToken('');setCustomer(null);setAccountOpen(false);
  }
  async function showOrders(){
    if(!token){setAccountOpen(true);return;}
    try{const response=await fetch('/api/v1/orders/mine',{headers:{Authorization:'Bearer '+token}}),result=await response.json();if(!response.ok)throw new Error(result.error||'Unable to load orders');setHistory(result.data||[]);setHistoryOpen(true);setAccountOpen(false);}
    catch(error){setAuthMessage(error instanceof Error?error.message:'Unable to load orders');}
  }
  async function submitCheckout(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setCheckoutBusy(true);setCheckoutMessage("");
    try{
      let savedId=addressId;
      if(token&&saveAddress&&!savedId){
        const addressResponse=await fetch('/api/v1/customers/addresses',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(ship)});
        const addressResult=await addressResponse.json();
        if(!addressResponse.ok)throw new Error(addressResult.message||addressResult.error||'Address could not be saved');
        savedId=addressResult.data.address_id;
      }
      const idempotencyKey=globalThis.crypto?.randomUUID?.()||('order-'+Date.now()+'-'+Math.random().toString(36).slice(2));
      const response=await fetch('/api/v1/checkout',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':idempotencyKey,...(token?{Authorization:'Bearer '+token}:{})},body:JSON.stringify({cart_id:cartId,email:ship.email,shipping_address:ship,...(savedId?{address_id:savedId}:{})})});
      const result=await response.json();
      if(!response.ok)throw new Error(result.message||result.error||'Order could not be placed');
      setCartItems([]);setCheckoutOpen(false);setCartOpen(false);setCheckoutMessage("");
      window.alert('Order placed successfully. Order number: '+result.data.order_id);
    }catch(error){setCheckoutMessage(error instanceof Error?error.message:'Checkout failed. Please try again.');}
    finally{setCheckoutBusy(false);}
  }

  return <>
    <nav className="storeNav"><a className="storeBrand" href="/">◈ DemoStore</a><button className="mobileMenu" onClick={()=>setMobileMenu(v=>!v)} aria-label="Toggle navigation"><Menu/></button><div className={'navLinks '+(mobileMenu?'open':'')}><a href="#catalog">Shop</a><a href="#categories">Categories</a><a href="#catalog">Offers</a><button type="button" className="accountLink" onClick={()=>setAccountOpen(true)}>{customer?customer.name:"Sign in"}</button><button type="button" className="cartLink" onClick={()=>setCartOpen(true)}><ShoppingCart size={17}/> Cart <b>{cartCount}</b></button></div></nav>
    <main>
      <section className="hero"><div className="heroCopy"><small>AI-POWERED SHOPPING EXPERIENCE</small><h1>Find what you need.<br/><em>Just ask.</em></h1><p>Explore our catalogue and discover products for every need.</p><form className="search" onSubmit={submitSearch}><Search size={21}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search products, brands or categories" aria-label="Search products"/><button type="submit">Search</button></form><div className="heroMeta"><span>✓ Live product catalogue</span><span>✓ Secure database connection</span></div></div><div className="heroArt"><div className="artCircle">◈</div><div className="artCard"><span>FEATURED COLLECTION</span><strong>Discover<br/>something new.</strong><small>{total.toLocaleString('en-IN')} products to explore</small></div></div></section>
      <section className="catalog" id="catalog"><div className="catalogHeading"><div><small className="eyebrow">THE COLLECTION</small><h2>Explore the catalogue</h2><p>{loading?'Loading products…':total.toLocaleString('en-IN')+' products available in the demo store'}</p></div><div className="sortControl"><SlidersHorizontal size={17}/><select value={sort} onChange={e=>{setPage(1);setSort(e.target.value)}} aria-label="Sort products"><option value="featured">Featured first</option><option value="newest">Newest</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option><option value="name">Name</option></select></div></div>
      <div className="catalogLayout"><aside className="filters" id="categories"><h3>Categories</h3><button className={!category?'category active':'category'} onClick={()=>{setPage(1);setCategory('')}}>All products <span>{total.toLocaleString('en-IN')}</span></button>{categories.map(c=><button key={c} className={category.toLowerCase()===c.toLowerCase()?'category active':'category'} onClick={()=>{setPage(1);setCategory(c.toLowerCase())}}>{c}<ArrowRight size={14}/></button>)}<div className="filterNote"><Package size={18}/><b>Live catalogue</b><small>Products and availability are loaded directly from the store database.</small></div></aside>
      <div className="productArea">{error&&<div className="stateBox error"><b>Unable to load the catalogue</b><span>{error}</span><button onClick={()=>{setSearch(s=>s+' ');setSearch(s=>s.trim())}}><RefreshCw size={15}/> Retry</button></div>}
      {loading?<div className="productGrid">{Array.from({length:8},(_,i)=><div className="productSkeleton" key={i}><div/><span/><span/></div>)}</div>:!error&&products.length===0?<div className="stateBox"><Package size={30}/><b>No products found</b><span>Try another search or clear the category filter.</span><button onClick={()=>{setQuery('');setSearch('');setCategory('');setPage(1)}}>Clear filters</button></div>:!error&&<><div className="resultLine">Showing <b>{((page-1)*limit)+1}–{Math.min(page*limit,total)}</b> of <b>{total.toLocaleString('en-IN')}</b> products</div><div className="productGrid">{products.map(p=><article className="productCard" key={p.product_id}><button className="productVisual" onClick={()=>setSelected(p)} aria-label={'View '+p.name}>{(p.image_url||p.images?.[0])?<img src={p.image_url||p.images?.[0]} alt={p.name} loading="lazy"/>:<><span className="visualIcon">{categoryIcon[(p.category_id||'').toLowerCase()]||'◇'}</span><small>{p.category||'COLLECTION'}</small></>}</button><div className="productInfo"><small className="productCategory">{p.category||'General'}{p.brand?' · '+p.brand:''}</small><button className="productName" onClick={()=>setSelected(p)}>{p.name||p.title}</button><p className="productDescription">{p.description||'Explore product details and specifications.'}</p>{p.specifications&&<div className="productSpecPreview">{Object.entries(p.specifications).filter(([k])=>['processor','ram','storage','display_size'].includes(k)).slice(0,3).map(([k,v])=><span key={k}>{specLabel(k)}: {specValue(v)}</span>)}</div>}<div className="priceRow"><strong>{money(p.price,p.currency||'INR')}</strong>{p.compare_at_price&&p.compare_at_price>p.price&&<><del>{money(p.compare_at_price,p.currency||'INR')}</del><span className="discountBadge">{discountPct(p)}% OFF</span></>}</div><div className="cardBottom"><span className={(p.stock_quantity||0)>0?'inStock':'outStock'}>{p.availability==='not_verified'?'Availability not verified':(p.stock_quantity||0)>0?(p.stock_quantity)+' in stock':'Out of stock'}</span><button disabled={p.availability==='not_verified'||(p.stock_quantity||0)<=0||cartBusy} onClick={()=>addToCart(p)} aria-label={'Add '+p.name+' to cart'}><ShoppingCart size={16}/> Add</button></div></div></article>)}</div><div className="pagination"><span>Page {page} of {pages}</span><div><button disabled={page<=1} onClick={()=>setPage(p=>p-1)} aria-label="Previous page"><ChevronLeft/></button><button disabled={page>=pages} onClick={()=>setPage(p=>p+1)} aria-label="Next page"><ChevronRight/></button></div></div></>}</div></div></section>
    </main>
    {selected&&<div className="modalBackdrop" onClick={()=>setSelected(null)}><section className="productModal" onClick={e=>e.stopPropagation()}><button className="modalClose" onClick={()=>setSelected(null)} aria-label="Close"><X/></button><small className="productCategory">{selected.category} · {selected.brand}</small><h2>{selected.name}</h2><p>{selected.description}</p><div className="detailPrice"><h3>{money(selected.price,selected.currency||'INR')}</h3>{selected.compare_at_price&&selected.compare_at_price>selected.price&&<><del>{money(selected.compare_at_price,selected.currency||'INR')}</del><span className="discountBadge">{discountPct(selected)}% OFF</span></>}</div>{selected.source_data?.price_checked_at&&<p className="priceSource">Price checked {new Date(selected.source_data.price_checked_at).toLocaleDateString('en-IN')} · {selected.source_data.marketplace||'Retail reference'} {selected.source_data.source_url&&<a href={selected.source_data.source_url} target="_blank" rel="noreferrer">View source</a>}</p>}<p className="modalStock">{selected.availability==='not_verified'?'Availability not verified':(selected.stock_quantity||0)>0?selected.stock_quantity+' units available':'Currently out of stock'}</p>{selected.specifications&&<div className="specList">{Object.entries(selected.specifications).filter(([k])=>k!=="catalogue_type").map(([k,v])=><div key={k}><span>{specLabel(k)}</span><b>{specValue(v)}</b></div>)}</div>}{selected.variants?.map(v=><p key={v.name}><b>{v.name}:</b> {v.options.join(', ')}</p>)}<button className="primaryButton" disabled={selected.availability==='not_verified'||(selected.stock_quantity||0)<=0||cartBusy} onClick={()=>addToCart(selected)}><ShoppingCart size={17}/> Add to cart</button></section></div>}
    {cartOpen&&<div className="modalBackdrop" onClick={()=>setCartOpen(false)}><section className="productModal cartModal" onClick={e=>e.stopPropagation()}><button className="modalClose" onClick={()=>setCartOpen(false)} aria-label="Close"><X/></button><small className="productCategory">YOUR SHOPPING</small><h2>Shopping cart</h2>{cartError&&<p className="cartError">{cartError}</p>}{cartItems.length===0?<p>Your cart is empty. Add products to get started.</p>:<><div className="cartItems">{cartItems.map(item=><div className="cartItem" key={item.product_id}><div><b>{item.name}</b><small>{money(item.price,item.currency||'INR')} each</small></div><div className="cartQty"><button disabled={cartBusy} onClick={()=>changeQuantity(item,item.quantity-1)} aria-label="Decrease quantity">−</button><span>{item.quantity}</span><button disabled={cartBusy} onClick={()=>changeQuantity(item,item.quantity+1)} aria-label="Increase quantity">+</button></div><strong>{money(item.price*item.quantity,item.currency||'INR')}</strong><button className="removeCartItem" disabled={cartBusy} onClick={()=>removeFromCart(item.product_id)}>Remove</button></div>)}</div><div className="cartTotal"><span>Subtotal</span><strong>{money(cartTotal)}</strong></div><p className="cartNote">Shipping and taxes, if applicable, are calculated at checkout.</p><button className="primaryButton" onClick={()=>{setCheckoutOpen(true);setCheckoutMessage("");}}>Proceed to checkout</button></>}</section></div>}

    {accountOpen&&<div className="modalBackdrop" onClick={()=>setAccountOpen(false)}><section className="productModal" onClick={e=>e.stopPropagation()}><button className="modalClose" onClick={()=>setAccountOpen(false)}><X/></button>{customer?<><h2>Hello, {customer.name}</h2><p>{customer.email}</p><button className="primaryButton" onClick={showOrders}>My orders</button><button className="secondaryButton" onClick={logout}>Sign out</button></>:<><h2>{authMode==='login'?'Customer login':'Create account'}</h2><div className="authSwitch"><button type="button" onClick={()=>setAuthMode('login')}>Login</button><button type="button" onClick={()=>setAuthMode('register')}>Register</button></div><form className="dataForm" onSubmit={authSubmit}>{authMode==='register'&&<input name="name" placeholder="Full name" required/>}<input name="email" type="email" placeholder="Email" required/><input name="password" type="password" minLength={8} placeholder="Password (8+ characters)" required/><button className="primaryButton" disabled={authBusy}>{authMode==='login'?'Sign in':'Register'}</button></form>{authMessage&&<p className="cartError">{authMessage}</p>}</>}</section></div>}
    {checkoutOpen&&<div className="modalBackdrop" onClick={()=>setCheckoutOpen(false)}><section className="productModal checkoutModal" onClick={e=>e.stopPropagation()}><button className="modalClose" onClick={()=>setCheckoutOpen(false)}><X/></button><h2>Shipping details</h2>{checkoutMessage&&<p className="cartError">{checkoutMessage}</p>}{token&&addresses.length>0&&<label className="addressChoice">Saved address <select value={addressId} onChange={e=>{setAddressId(e.target.value);const a=addresses.find(x=>x.address_id===e.target.value);if(a)setShip(v=>({...v,...a}));}}><option value="">New address</option>{addresses.map(a=><option key={a.address_id} value={a.address_id}>{a.line1}, {a.city}</option>)}</select></label>}<form className="dataForm" onSubmit={submitCheckout}><input placeholder="Full name" required value={ship.full_name} onChange={e=>setShip(v=>({...v,full_name:e.target.value}))}/>{!customer&&<input type="email" placeholder="Email" required value={ship.email} onChange={e=>setShip(v=>({...v,email:e.target.value}))}/>}<input placeholder="Phone" required value={ship.phone} onChange={e=>setShip(v=>({...v,phone:e.target.value}))}/><input placeholder="Address line 1" required value={ship.line1} onChange={e=>setShip(v=>({...v,line1:e.target.value}))}/><input placeholder="Address line 2" value={ship.line2} onChange={e=>setShip(v=>({...v,line2:e.target.value}))}/><div className="formColumns"><input placeholder="City" required value={ship.city} onChange={e=>setShip(v=>({...v,city:e.target.value}))}/><input placeholder="State" required value={ship.state} onChange={e=>setShip(v=>({...v,state:e.target.value}))}/></div><input placeholder="Postal code" required value={ship.postal_code} onChange={e=>setShip(v=>({...v,postal_code:e.target.value}))}/><input placeholder="Country" required value={ship.country} onChange={e=>setShip(v=>({...v,country:e.target.value}))}/>{customer&&<label className="saveAddress"><input type="checkbox" checked={saveAddress} onChange={e=>setSaveAddress(e.target.checked)}/> Save address to account</label>}<p className="cartNote">Demo checkout: Cash on Delivery. No online payment is taken.</p><button className="primaryButton" disabled={checkoutBusy||!cartItems.length}>{checkoutBusy?'Placing order…':'Place order · '+money(cartTotal)}</button></form></section></div>}
    {historyOpen&&<div className="modalBackdrop" onClick={()=>setHistoryOpen(false)}><section className="productModal" onClick={e=>e.stopPropagation()}><button className="modalClose" onClick={()=>setHistoryOpen(false)}><X/></button><h2>My orders</h2>{history.length?history.map(o=><div className="historyOrder" key={o.order_id}><b>{o.order_id}</b><span>{o.status} · {money(o.total)}</span><small>{new Date(o.created_at).toLocaleString()}</small></div>):<p>No orders yet.</p>}</section></div>}

    <div className="chatLauncher"><button type="button" onClick={()=>setChatOpen(v=>!v)} aria-label={chatOpen?'Close shopping assistant':'Open shopping assistant'}>{chatOpen?'Close':'Chat'}</button></div>
    {chatOpen&&<section className="chatPanel" aria-label="AI shopping assistant"><header className="chatHeader"><div><b>Shopping assistant</b><small>Powered by AI · Live store catalogue</small></div><div className="chatHeaderActions">{customer&&<button type="button" onClick={()=>setChatHistoryOpen(v=>!v)} aria-label="My conversations"><MessageSquare size={16}/> History</button>}<button type="button" onClick={startNewChat} aria-label="New conversation">New chat</button><button type="button" onClick={()=>setChatOpen(false)} aria-label="Close chat"><X size={18}/></button></div></header>{chatHistoryOpen&&<div className="chatHistoryPanel"><b>My conversations</b>{chatConversations.length?chatConversations.map(c=><button type="button" key={c.session_id} onClick={()=>openChatConversation(c.session_id)}><span>{c.title||'Conversation'}</span><small>{new Date(c.updated_at||c.created_at).toLocaleString()}</small></button>):<p>No saved conversations yet.</p>}</div>}<div className="chatThread">{chatMessages.map((m,i)=><div key={i} className={'chatBubble '+m.role}><ChatAnswer content={m.content} products={m.products||[]} onProductClick={p=>{if(p?.product_id)window.location.href="/?product="+encodeURIComponent(p.product_id);}}/>{m.products?.length>0&&<div className="chatProducts"><div className="chatProductsHeading">Recommended from our catalogue</div>{m.products.slice(0,5).map(p=><article className="chatProductCard" key={p.product_id}><button type="button" className="chatProductImage" onClick={()=>{if(p?.product_id)window.location.href="/?product="+encodeURIComponent(p.product_id);}} aria-label={"View "+p.name}>{p.image_url?<img src={p.image_url} alt={p.name} loading="lazy"/>:<Package size={24}/>}</button><div className="chatProductInfo"><button type="button" className="chatProductName" onClick={()=>{if(p?.product_id)window.location.href="/?product="+encodeURIComponent(p.product_id);}}>{p.name}</button><strong className="chatProductPrice">{money(p.price,p.currency||"INR")}</strong><span className="chatProductStock">{Number.isFinite(Number(p.stock_quantity))&&p.stock_quantity!==null&&p.stock_quantity!==''?(Number(p.stock_quantity)>0?'In Stock':'Out of Stock'):(/^(in stock|available)$/i.test(String(p.availability||p.stock_status||''))?'In Stock':(/^(out of stock|unavailable)$/i.test(String(p.availability||p.stock_status||''))?'Out of Stock':'Availability not confirmed'))}</span>{p.specifications&&<small className="chatProductSpecs">{Object.entries(p.specifications).filter(([k])=>["processor","ram","storage","display_size","display_type"].includes(k)).slice(0,3).map(([k,v])=>specLabel(k)+": "+specValue(v)).join(" · ")}</small>}<button type="button" className="chatProductDetails" onClick={()=>{if(p?.product_id)window.location.href="/?product="+encodeURIComponent(p.product_id);}}>View details <ArrowRight size={13}/></button></div></article>)}</div>}</div>)}{chatBusy&&<div className="chatBubble assistant">Checking the catalogue…</div>}</div>{chatError&&<p className="chatError">{chatError}</p>}<form className="chatComposer" onSubmit={sendChat}><input value={chatInput} onChange={e=>setChatInput(e.target.value)} placeholder="Ask about products, prices or stock…" aria-label="Message shopping assistant"/><button type="submit" disabled={chatBusy||!chatInput.trim()}>Send</button></form></section>}
    <footer><a href="/">DemoStore</a><a href="/admin">Admin dashboard <ArrowRight size={14}/></a><a href="/api/health">API status</a></footer>
  </>;
}

const nav=[['Overview',LayoutDashboard],['Conversations',MessageSquare],['Leads',Users],['Products',Package],['Knowledge Base',BrainCircuit],['Analytics',ChartNoAxesCombined],['Settings',Settings]] as const;
function Admin(){return <div className="admin"><aside><div className="brand">◈ Chatbot<span>PLATFORM</span></div><small>WORKSPACE</small>{nav.map(([label,Icon],i)=><div className={'item '+(!i?'active':'')} key={label}><Icon size={18}/>{label}</div>)}<div className="profile">A　 Administrator</div></aside><main><header><div><small>WORKSPACE / OVERVIEW</small><h1>Dashboard overview</h1></div><span className="pill">Demo Store</span></header><section className="welcome"><div><small>PLATFORM OVERVIEW</small><h2>Your commerce assistant, at a glance.</h2><p>Connect your data sources to start seeing conversations, leads and customer insights.</p></div><BrainCircuit size={64}/></section><section className="stats">{[['Conversations','—'],['Captured leads','—'],['Products indexed','5,000'],['Knowledge sources','—']].map(x=><article key={x[0]}><p>{x[0]}</p><strong>{x[1]}</strong><small>{x[0]==='Products indexed'?'Live catalogue count':'Awaiting data connection'}</small></article>)}</section><section className="panel"><h3>Getting started</h3><ol><li>Product catalogue connected to MongoDB Atlas.</li><li>Complete shopping cart and checkout workflow.</li><li>Configure Groq and the conversation workflow.</li><li>Add knowledge sources and test the chatbot widget.</li></ol></section></main></div>}
function App(){return location.pathname.startsWith('/admin')?<Admin/>:<Store/>}
createRoot(document.getElementById('root')!).render(<App/>);
