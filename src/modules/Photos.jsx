import React, { useEffect, useRef, useState } from 'react'
import Icon from '../Icon.jsx'
import { sb, check } from '../lib.js'
import { ask } from '../dialog.jsx'

// Photos attached to a scorecard deviation. Files live in the private "eval-photos" bucket,
// under <scorecard id>/…, so only people who can see that scorecard can open them.
export const BUCKET = 'eval-photos'
export const MAX_PHOTOS = 3
const urls = new Map() // path -> signed URL (valid 1 hour)

async function signed(paths) {
  const need = paths.filter((p) => !urls.has(p))
  if (need.length) {
    const { data } = await sb.storage.from(BUCKET).createSignedUrls(need, 3600)
    ;(data || []).forEach((d) => d.signedUrl && urls.set(d.path, d.signedUrl))
  }
  return paths.map((p) => urls.get(p))
}

// shrink a phone photo (3–5 MB) to a ~300 KB JPEG, max 1600 px on the long side
function shrink(file) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const src = URL.createObjectURL(file)
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight))
      const c = document.createElement('canvas')
      c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k)
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
      URL.revokeObjectURL(src)
      c.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read this photo.'))), 'image/jpeg', 0.72)
    }
    img.onerror = () => { URL.revokeObjectURL(src); reject(new Error('This file is not a photo the browser can read.')) }
    img.src = src
  })
}

export async function removePhotos(paths) {
  if (paths?.length) await sb.storage.from(BUCKET).remove(paths)
}

export default function Photos({ evalId, paths = [], editable, onChange, pickerRef = null }) {
  const [list, setList] = useState([])
  const [busy, setBusy] = useState(0)
  const [big, setBig] = useState(null)
  const input = useRef(null)
  useEffect(() => { let on = true; if (paths.length) signed(paths).then((u) => on && setList(u)); else setList([]); return () => { on = false } }, [paths.join('|')])

  async function add(files) {
    const room = MAX_PHOTOS - paths.length
    const pick = [...files].slice(0, room)
    if (files.length > room) ask.alert(`Up to ${MAX_PHOTOS} photos per deviation. ${room ? `Only the first ${room} were added.` : ''}`)
    if (!pick.length) return
    setBusy(pick.length)
    const added = []
    try {
      for (const f of pick) {
        const blob = await shrink(f)
        const path = `${evalId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`
        check(await sb.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg' }))
        added.push(path); setBusy((n) => n - 1)
      }
    } catch (x) { ask.alert('Photo not uploaded: ' + x.message) }
    setBusy(0)
    if (added.length) onChange([...paths, ...added])
  }
  async function del(i) {
    if (!await ask.confirm('Remove this photo?')) return
    const p = paths[i]
    try { check(await sb.storage.from(BUCKET).remove([p])) } catch (x) { return ask.alert(x.message) }
    urls.delete(p); onChange(paths.filter((_, j) => j !== i))
  }

  // with pickerRef the "Add photo" button is not shown: the owner opens the picker itself (e.g. a clip in a comment box)
  if (pickerRef) pickerRef.current = { open: () => input.current?.click(), full: paths.length >= MAX_PHOTOS, busy: busy > 0 }
  if (!editable && !paths.length) return null
  return (
    <div className="photos">
      {list.map((u, i) => u && (
        <span key={paths[i]} className="thumb">
          <img src={u} alt={`Photo ${i + 1}`} loading="lazy" onClick={() => setBig(u)} />
          {editable && <button className="thumbx" aria-label="Remove photo" onClick={() => del(i)}><Icon name="x" size={13} /></button>}
        </span>))}
      {busy > 0 && <span className="thumb uploading">Uploading…</span>}
      {editable && (pickerRef || (paths.length < MAX_PHOTOS && !busy)) && <>
        {!pickerRef && <button type="button" className="small addphoto" onClick={() => input.current?.click()}>Add photo</button>}
        <input ref={input} type="file" accept="image/*" multiple hidden onChange={(x) => { add(x.target.files); x.target.value = '' }} />
      </>}
      {big && <div className="lightbox" onClick={() => setBig(null)}><img src={big} alt="Photo" /><button className="lbx" aria-label="Close"><Icon name="x" /></button></div>}
    </div>
  )
}
