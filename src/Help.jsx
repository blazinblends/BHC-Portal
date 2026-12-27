// Help: the "?" button in the top bar opens a short guide to the screen you are on, in English or Spanish
import React, { useEffect, useState } from 'react'
import Icon from './Icon.jsx'
import { createPortal } from 'react-dom'

// each guide: what it is for, then one line per part of the screen, then the numbers worth knowing
const G = {
  home: {
    en: { t: 'Desktop', a: 'Your starting point. Each tile opens a module you have access to.', s: [
      ['Your store', 'Store accounts see their Labor % live (updated every 5 minutes from Toast) and the Food cost % of last week.'],
      ['Modules', 'You only see the modules you were given. Ask the master account for access to others.'],
      ['Menu', 'The menu on the left takes you between modules and lets you change your password.']] },
    es: { t: 'Inicio', a: 'Tu punto de partida. Cada recuadro abre un módulo al que tienes acceso.', s: [
      ['Tu tienda', 'Las cuentas de tienda ven su Labor % en vivo (se actualiza cada 5 minutos desde Toast) y el Food cost % de la semana pasada.'],
      ['Módulos', 'Solo ves los módulos que te asignaron. Para entrar a otros, pídelo a la cuenta master.'],
      ['Menú', 'El menú de la izquierda te lleva de un módulo a otro y te deja cambiar tu contraseña.']] },
  },
  production: {
    en: { t: 'Production & Supply', a: 'Spice & sauce orders from the stores to Production, the supplies the company buys, and what Production has to make.', s: [
      ['New Order · My Orders', 'Stores order spices and sauces and confirm what they received.'],
      ['Spice Orders', 'Every order and its status: Submitted, Prepared, Shipped, Delivered.'],
      ['Supply Orders', 'Company-bought goods (paper, bags, uniforms) and where they are.'],
      ['Production List · Production Stock', 'What to make today, and what is on the shelf in the plant.'],
      ['My Deliveries', 'Drivers see the orders to deliver and mark them Delivered.'],
      ['Analytics', 'What each store orders over time, and its cost at recipe prices.'],
      ['Settings (gear)', 'Products, PARs, stores and ingredient costs. Admins only.']] },
    es: { t: 'Production & Supply', a: 'Los pedidos de especias y salsas de las tiendas a Producción, los suministros que compra la empresa y lo que Producción tiene que hacer.', s: [
      ['New Order · My Orders', 'Las tiendas piden especias y salsas y confirman lo que recibieron.'],
      ['Spice Orders', 'Cada pedido y su estado: Submitted, Prepared, Shipped, Delivered.'],
      ['Supply Orders', 'Lo que compra la empresa (papel, bolsas, uniformes) y dónde está.'],
      ['Production List · Production Stock', 'Lo que hay que hacer hoy y lo que hay en el estante de la planta.'],
      ['My Deliveries', 'Los choferes ven los pedidos por entregar y los marcan como entregados.'],
      ['Analytics', 'Lo que pide cada tienda en el tiempo y su costo con el precio de receta.'],
      ['Settings (engranaje)', 'Productos, PARs, tiendas y costo de ingredientes. Solo admins.']] },
  },
  evaluations: {
    en: { t: 'Evaluations', a: 'Monthly store inspections and store manager scorecards.', s: [
      ['Scorecards', 'Every scorecard with its score. Store managers see their own and can comment.'],
      ['New scorecard', 'Evaluators score each aspect and add notes. Food Cost fills in from Finances.'],
      ['Team', 'Who works in each store, from Toast.'],
      ['Analytics', 'Score trends by store and by manager.'],
      ['Settings (gear)', 'Aspects and weights, employees and the change log. Admins only.']] },
    es: { t: 'Evaluations', a: 'Las inspecciones mensuales de las tiendas y las scorecards de los managers.', s: [
      ['Scorecards', 'Todas las scorecards con su puntaje. Los managers ven las suyas y pueden comentar.'],
      ['New scorecard', 'Los evaluadores califican cada aspecto y agregan notas. El Food Cost se llena solo desde Finances.'],
      ['Team', 'Quién trabaja en cada tienda, según Toast.'],
      ['Analytics', 'La tendencia de los puntajes por tienda y por manager.'],
      ['Settings (engranaje)', 'Aspectos y pesos, empleados y el registro de cambios. Solo admins.']] },
  },
  inventory: {
    en: { t: 'Store Inventory', a: 'Each store counts its inventory and the order to each vendor comes out of the count.', s: [
      ['Count & Orders', 'Count every item; the order is what is missing to reach the PAR.'],
      ['Inventory Status', 'The last count of each store and what it ordered.'],
      ['History', 'Past counts and orders.'],
      ['Settings (gear)', 'Items, vendors and each store\u2019s PARs. Admins only.']] },
    es: { t: 'Store Inventory', a: 'Cada tienda cuenta su inventario y el pedido a cada proveedor sale de ese conteo.', s: [
      ['Count & Orders', 'Se cuentan todos los productos; el pedido es lo que falta para llegar al PAR.'],
      ['Inventory Status', 'El último conteo de cada tienda y lo que pidió.'],
      ['History', 'Los conteos y pedidos anteriores.'],
      ['Settings (engranaje)', 'Productos, proveedores y los PARs de cada tienda. Solo admins.']] },
  },
  tasks: {
    en: { t: 'Tasks', a: 'What each person has to do, by module: some every day, week or month, some only once.', s: [
      ['My Tasks', 'Your tasks for this period. Mark each one done when it is done; overdue ones show in red.'],
      ['Manage', 'For the Admin of a module (and the master account), module by module: choose the module, the role and the people (everyone with the role, or only some), how often and which stores; turn tasks on or off.'],
      ['Completion', 'How well tasks are done: % completed, on time, late and missed, by store and by task, for the period chosen.'],
      ['Built-in tasks', 'Store Manager: schedule, spice order, inventory count, cash deposit, scorecard review, employee reviews. Chief of Production: count ingredients, count what was produced, run the production list, prepare the orders, load the shipment. They close by themselves when the portal sees the work; only the schedule and the cash deposit are marked by hand.']], n: [
      ['The red number', 'In the menu, next to Tasks: how many of your tasks are still open.']] },
    es: { t: 'Tasks', a: 'Lo que cada persona tiene que hacer, por módulo: unas cada día, semana o mes, otras una sola vez.', s: [
      ['My Tasks', 'Tus tareas de este periodo. Márcalas hechas cuando las termines; las vencidas salen en rojo.'],
      ['Manage', 'Para el Admin de cada módulo (y la cuenta master), módulo por módulo: eliges el módulo, el rol y las personas (todos los del rol o solo algunos), cada cuánto y qué tiendas; y enciendes o apagas cada tarea.'],
      ['Completion', 'Qué tanto se cumplen las tareas: % completado, a tiempo, tarde y sin hacer, por tienda y por tarea, en el periodo que elijas.'],
      ['Tareas predeterminadas', 'Store Manager: horario, pedido de especias, inventario, depósito, revisar su scorecard y evaluar a sus empleados. Chief of Production: inventario de ingredientes, inventario de lo producido, lista de producción, preparar las órdenes y cargar el envío. Se cierran solas cuando el portal ve el trabajo hecho; solo el horario y el depósito se marcan a mano.']], n: [
      ['El número rojo', 'En el menú, junto a Tasks: cuántas tareas tuyas siguen abiertas.']] },
  },
  finances: {
    en: { t: 'Finances', a: 'The company\u2019s numbers: sales from Toast, purchases from the suppliers, labor and profit, by store.', s: [
      ['P&L', 'The P&L Report and its sections: Sales, Labor, Food Cost and Cost Summary. Pick the period and the store at the top.'],
      ['Production & Supply', 'What Production bought, what it charged the stores, and the stock in the plant.'],
      ['Goals', 'Each store against its goals.'],
      ['Analytics', 'Month by month (P&L Trend), store against store, and the store ranking.'],
      ['Settings (gear)', 'Goals, the delivery apps\u2019 commission, payroll taxes and the category rules. Master account only.']], n: [
      ['Net sales', 'Toast sales minus the delivery apps\u2019 commission. Every % is on net sales.'],
      ['Food cost', 'Food, beverage, packaging, and the spices & sauces each store ordered from Production.'],
      ['Labor', 'Toast wages plus payroll taxes and benefits.'],
      ['Prime cost', 'Food cost plus labor.'],
      ['Other expenses', 'Chemicals, equipment, repairs, fees, rent and the rest.'],
      ['Profit', 'Net sales minus food, labor and other expenses.']] },
    es: { t: 'Finances', a: 'Los números de la empresa: ventas de Toast, compras a los proveedores, labor y ganancia, por tienda.', s: [
      ['P&L', 'El P&L Report y sus secciones: Sales, Labor, Food Cost y Cost Summary. Arriba eliges el periodo y la tienda.'],
      ['Production & Supply', 'Lo que compró Producción, lo que les cobró a las tiendas y el inventario de la planta.'],
      ['Goals', 'Cada tienda contra sus metas.'],
      ['Analytics', 'Mes a mes (P&L Trend), tienda contra tienda y el ranking de tiendas.'],
      ['Settings (engranaje)', 'Metas, la comisión de las apps, los impuestos de nómina y las reglas de categorías. Solo la cuenta master.']], n: [
      ['Net sales', 'La venta de Toast menos la comisión de las apps. Todos los % son sobre la venta neta.'],
      ['Food cost', 'Comida, bebidas, empaques, y las especias y salsas que cada tienda le pidió a Producción.'],
      ['Labor', 'Los sueldos de Toast más impuestos y beneficios de nómina.'],
      ['Prime cost', 'Food cost más labor.'],
      ['Other expenses', 'Químicos, equipos, reparaciones, fees, renta y lo demás.'],
      ['Profit', 'La venta neta menos comida, labor y otros gastos.']] },
  },
  fryplanner: {
    en: { t: 'Fry Planner', a: 'How much chicken and fries to drop, and when, from Toast sales.', s: [
      ['Station', 'The fryer screen: the next drop and what is in the warmer. Tap Cooked when a batch is done.'],
      ['Plan', 'The forecast for a day, hour by hour.'],
      ['Accuracy Test', 'A day replayed with the real orders: what was sold, cooked, thrown away and how long orders waited.'],
      ['Settings (gear)', 'Cook and hold times, drop sizes and the surge adjustment.']], n: [
      ['Replace when sold', 'A new batch drops when the one in the warmer is that % sold.'],
      ['Surge', 'When orders run far above the forecast, the plan goes up for a while.']] },
    es: { t: 'Fry Planner', a: 'Cuánto pollo y papas tirar, y cuándo, según las ventas de Toast.', s: [
      ['Station', 'La pantalla de la freidora: la próxima tanda y lo que hay en el warmer. Se toca Cooked cuando sale una tanda.'],
      ['Plan', 'El pronóstico de un día, hora por hora.'],
      ['Accuracy Test', 'Un día repetido con las órdenes reales: lo vendido, lo cocinado, lo que se botó y cuánto esperaron las órdenes.'],
      ['Settings (engranaje)', 'Tiempos de cocción y de warmer, tamaño de tandas y el ajuste por surge.']], n: [
      ['Replace when sold', 'Sale una tanda nueva cuando la del warmer ya se vendió en ese %.'],
      ['Surge', 'Cuando entran muchas más órdenes que el pronóstico, el plan sube por un rato.']] },
  },
  workspace: {
    en: { t: 'Users & Permissions', a: 'The people who use the portal and what each can open.', s: [
      ['Add person', 'Bring them from Toast or type their name and e-mail, then tick the modules and one role in each.'],
      ['Store Manager', 'Choose the store or stores they manage. They sign in with each store\u2019s e-mail for store work.'],
      ['Deactivate', 'People are deactivated, never deleted, so their history stays.'],
      ['Store accounts', 'Each store\u2019s e-mail is in Stores.']] },
    es: { t: 'Users & Permissions', a: 'Las personas que usan el portal y lo que cada una puede abrir.', s: [
      ['Add person', 'Tráela de Toast o escribe su nombre y correo, y luego marca los módulos y un rol en cada uno.'],
      ['Store Manager', 'Elige la tienda o tiendas que maneja. Para el trabajo de tienda entra con el correo de cada tienda.'],
      ['Desactivar', 'A las personas se les desactiva, nunca se borran, para no perder su historial.'],
      ['Cuentas de tienda', 'El correo de cada tienda está en Stores.']] },
  },
  stores: {
    en: { t: 'Stores', a: 'The company\u2019s stores. Every module uses this list.', s: [
      ['Store card', 'Name, address, manager, and the store\u2019s account (its e-mail, access and password).'],
      ['Sync with Toast', 'Brings the address, phone and hours from Toast.']] },
    es: { t: 'Stores', a: 'Las tiendas de la empresa. Todos los módulos usan esta lista.', s: [
      ['Tarjeta de la tienda', 'Nombre, dirección, manager y la cuenta de la tienda (su correo, accesos y contraseña).'],
      ['Sync with Toast', 'Trae la dirección, el teléfono y el horario desde Toast.']] },
  },
}

// anything can open the guide of the current screen: the menu's Help and the "?" beside a module's Settings
export const openHelp = () => dispatchEvent(new Event('openhelp'))
export function HelpTab() {
  return <button type="button" className="tabhelp" onClick={openHelp} aria-label="Help" title="Help">?</button>
}
export function HelpHost({ view }) {
  const [open, setOpen] = useState(false)
  useEffect(() => { const o = () => setOpen(true); addEventListener('openhelp', o); return () => removeEventListener('openhelp', o) }, [])
  const [lang, setLangRaw] = useState(() => { try { return localStorage.getItem('helpLang') || ((navigator.language || '').startsWith('es') ? 'es' : 'en') } catch { return 'en' } })
  const setLang = (l) => { setLangRaw(l); try { localStorage.setItem('helpLang', l) } catch {} }
  useEffect(() => { if (!open) return; const k = (e) => e.key === 'Escape' && setOpen(false); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [open])
  const g = G[view]?.[lang]
  if (!G[view]) return null
  if (!open) return null
  return <>
    {<div className="menuwrap cardwrap" onClick={() => setOpen(false)}>
      <div className="permcard helpcard" role="dialog" aria-label="Help" onClick={(e) => e.stopPropagation()}>
        <div className="permhead">
          <span className="avatar">?</span>
          <span className="pwho"><b>{g.t}</b><span className="pemail">{lang === 'es' ? 'Guía rápida' : 'Quick guide'}</span></span>
          <div className="seg helplang">{[['en', 'EN'], ['es', 'ES']].map(([k, l]) => <button key={k} className={lang === k ? 'on' : ''} onClick={() => setLang(k)}>{l}</button>)}</div>
          <button className="iconbtn" onClick={() => setOpen(false)} aria-label="Close"><Icon name="x" size={20} /></button>
        </div>
        <p className="helplead">{g.a}</p>
        <div className="permsec">{lang === 'es' ? 'Qué hay aquí' : 'What is here'}</div>
        <dl className="helplist">{g.s.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
        {g.n && <><div className="permsec">{lang === 'es' ? 'Qué significa cada número' : 'What the numbers mean'}</div>
          <dl className="helplist">{g.n.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl></>}
      </div>
    </div>}
  </>
}

// a "?" next to a setting: tap it for one or two lines on what the setting does
export function Tip({ text }) {
  const [at, setAt] = useState(null)   // where the box opens: fixed to the screen, so a card's edge never cuts it
  useEffect(() => {
    if (!at) return
    const c = () => setAt(null)
    const t = setTimeout(() => { addEventListener('click', c); addEventListener('scroll', c, true) }, 0)
    return () => { clearTimeout(t); removeEventListener('click', c); removeEventListener('scroll', c, true) }
  }, [at])
  if (!text) return null
  const toggle = (e) => {
    e.preventDefault(); e.stopPropagation()
    if (at) return setAt(null)
    const r = e.currentTarget.getBoundingClientRect(), w = Math.min(260, innerWidth - 16)
    setAt({ top: r.bottom + 6, left: Math.max(8, Math.min(r.left - 8, innerWidth - w - 8)), width: w })
  }
  return <span className="tipwrap">
    <button type="button" className="tipbtn" aria-label="What is this?" aria-expanded={!!at} onClick={toggle}>?</button>
    {at && <span className="tipbox" role="tooltip" style={{ top: at.top, left: at.left, maxWidth: at.width }} onClick={(e) => { e.preventDefault(); e.stopPropagation() }}>{text}</span>}
  </span>
}

// one "?" per settings card: it opens what every setting in that card does
export function CardHelp({ title, items }) {
  const [open, setOpen] = useState(false)
  useEffect(() => { if (!open) return; const k = (e) => e.key === 'Escape' && setOpen(false); addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [open])
  const list = (items || []).filter((x) => x && x[1])
  if (!list.length) return null
  return <span className="tipwrap" onClick={(e) => e.stopPropagation()}>
    <button type="button" className="tipbtn" aria-label={`What the ${title} settings do`} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(true) }}>?</button>
    {open && createPortal(<div className="menuwrap cardwrap" onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false) }}>
      <div className="permcard helpcard" role="dialog" aria-label={title} onClick={(e) => { e.preventDefault(); e.stopPropagation() }}>
        <div className="permhead">
          <span className="avatar">?</span>
          <span className="pwho"><b>{title}</b><span className="pemail">What each setting does</span></span>
          <button type="button" className="iconbtn" onClick={() => setOpen(false)} aria-label="Close"><Icon name="x" size={20} /></button>
        </div>
        <dl className="helplist">{list.map(([k, v]) => <React.Fragment key={k}><dt>{k}</dt><dd>{v}</dd></React.Fragment>)}</dl>
      </div>
    </div>, document.body)}
  </span>
}
