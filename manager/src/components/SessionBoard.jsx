import React, { useState, useEffect } from "react";

function formatTime(s) {
  if (!s || s <= 0) return "00:00:00";
  return [Math.floor(s/3600), Math.floor((s%3600)/60), s%60]
    .map(v => String(v).padStart(2,"0")).join(":");
}

function payBadge(status) {
  if (status === "paid")    return <span className="pay-badge pay-done">✅ Paid</span>;
  if (status === "partial") return <span className="pay-badge pay-partial">⚡ Partial</span>;
  if (status === "pending") return <span className="pay-badge pay-pending">⏳ Pending</span>;
  return null;
}

function statusInfo(session, type) {
  const icon = type === "ps5" ? "🎮" : "🖥";
  if (session.status === "offline") return { label:"Offline", cls:"status-offline", icon };
  if (session.status === "active" && session.is_paused) return { label:"Paused", cls:"status-paused", icon };
  if (session.status === "active" && session.time_remaining <= 300 && session.time_remaining > 0)
    return { label:"Low Time", cls:"status-low", icon };
  if (session.status === "active") return { label:"Running", cls:"status-active", icon };
  return { label:"Online", cls:"status-online", icon };
}

const ADD_OPTS    = [{l:"+15m",v:15},{l:"+30m",v:30},{l:"+1h",v:60},{l:"+1.5h",v:90}];
const REDUCE_OPTS = [{l:"-5m",v:5},{l:"-15m",v:15},{l:"-30m",v:30}];

// ── Quick Start (Trial) Modal ──────────────────────────────────────────────────
const TRIAL_DURATION_MIN = 10;
const TRIAL_COST_INR    = 30;

function QuickStartModal({ session, type, onQuickStart, onFullStart, onCancel, settings }) {
  const [name, setName] = useState("");

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal" style={{maxWidth:420}} onClick={e=>e.stopPropagation()}>
        {/* Trial header bar */}
        <div style={{
          background:"linear-gradient(135deg,#f59e0b,#ef4444)",
          borderRadius:"10px 10px 0 0",
          padding:"8px 16px",
          display:"flex", alignItems:"center", gap:8,
        }}>
          <span style={{fontSize:18}}>⚡</span>
          <span style={{fontWeight:700,color:"#fff",fontSize:14,letterSpacing:0.5}}>
            TRIAL SESSION
          </span>
          <span style={{
            background:"rgba(255,255,255,0.25)", borderRadius:6,
            padding:"2px 8px", fontSize:12, color:"#fff", marginLeft:"auto",
          }}>
            10–15 min · ₹{TRIAL_COST_INR}
          </span>
        </div>

        <div className="modal-body" style={{padding:"16px 20px 20px"}}>
          <div className="modal-header" style={{marginBottom:4}}>
            <h3>{type==="ps5"?"🎮":"🖥"} Quick Start (Trial) — {session.name}</h3>
            <button className="modal-close-btn" onClick={onCancel}>✕</button>
          </div>

          <p style={{fontSize:13,color:"var(--text-muted)",margin:"6px 0 14px"}}>
            Fixed trial of <strong>10–15 minutes</strong> at a flat rate of{" "}
            <strong style={{color:"var(--yellow)"}}>₹{TRIAL_COST_INR}</strong>.
            Session starts immediately — no extra steps.
          </p>

          {/* Fixed duration block (informational, no selection) */}
          <div style={{
            background:"var(--bg-card)", border:"1px solid var(--border)",
            borderRadius:8, padding:"10px 14px", marginBottom:14,
            display:"flex", alignItems:"center", gap:10,
          }}>
            <span style={{fontSize:20}}>⏱</span>
            <div>
              <div style={{fontSize:12,color:"var(--text-muted)"}}>Duration (fixed — custom time disabled)</div>
              <div style={{fontWeight:700,fontSize:15}}>10–15 minutes · ₹{TRIAL_COST_INR}</div>
            </div>
            <span style={{
              marginLeft:"auto", background:"var(--yellow)", color:"#000",
              borderRadius:6, padding:"2px 8px", fontSize:11, fontWeight:700,
            }}>TRIAL</span>
          </div>

          <div className="modal-section">
            <div className="modal-section-title">👤 Player Name (optional)</div>
            <input
              className="input-name player-name-big"
              placeholder="Player Name"
              value={name}
              autoFocus
              onChange={e=>setName(e.target.value)}
              onKeyDown={e=>e.key==="Enter"&&onQuickStart(name.trim(), TRIAL_DURATION_MIN)}
            />
          </div>

          <div className="form-actions" style={{marginTop:14}}>
            <button
              className="btn btn-start"
              style={{flex:2, background:"linear-gradient(135deg,#f59e0b,#ef4444)"}}
              onClick={() => onQuickStart(name.trim(), TRIAL_DURATION_MIN)}
            >
              ⚡ Start Trial Now
            </button>
            <button className="btn btn-secondary" onClick={onCancel}>✕</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Edit Details Modal ────────────────────────────────────────────────────────
function EditDetailsModal({ session, type, settings, onSave, onCancel }) {
  const pricing = settings?.pricing || {30:15,60:30,90:45,120:60};
  const DURATIONS = [
    {label:"30 min",value:30,price:pricing[30]||15},
    {label:"1 hr",  value:60,price:pricing[60]||30},
    {label:"1.5 hr",value:90,price:pricing[90]||45},
    {label:"2 hr",  value:120,price:pricing[120]||60},
  ];

  const snapDur = (() => {
    const m = Math.round((session.session_duration||0)/60);
    return DURATIONS.find(d=>d.value===m)?.value || 60;
  })();

  const [dur,   setDur]   = useState(snapDur);
  const [free,  setFree]  = useState(Math.round((session.free_seconds||0)/60));
  const [phone, setPhone] = useState(session.customer_phone||"");
  const [addr,  setAddr]  = useState(session.customer_address||"");
  const [games, setGames] = useState(session.games_played||"");
  const [cash,  setCash]  = useState(session.payment_cash > 0 ? String(session.payment_cash) : "");
  const [upi,   setUpi]   = useState(session.payment_upi  > 0 ? String(session.payment_upi)  : "");
  const [shutD, setShutD] = useState(settings?.shutdownDelay||30);

  const basePrice = DURATIONS.find(d=>d.value===dur)?.price || 0;
  const cashN     = Number(cash||0);
  const upiN      = Number(upi||0);
  const totalPaid = cashN + upiN;
  const remaining = Math.max(0, basePrice - totalPaid);

  return (
    <div className="modal-overlay" onClick={onCancel}>
      <div className="modal modal-lg" onClick={e=>e.stopPropagation()}>
        <div className="modal-header">
          <h3>{type==="ps5"?"🎮":"🖥"} Fill Details — {session.name}
            {session.customer_name ? ` · ${session.customer_name}` : ""}
          </h3>
          <button className="modal-close-btn" onClick={onCancel}>✕</button>
        </div>
        <div className="modal-body">
          {/* Duration */}
          <div className="modal-section">
            <div className="modal-section-title">⏱ Session Duration</div>
            <div className="duration-grid">
              {DURATIONS.map(o=>(
                <button key={o.value}
                  className={`btn btn-duration ${dur===o.value?"selected":""}`}
                  onClick={()=>setDur(o.value)}>
                  <span>{o.label}</span>
                  <span className="duration-price">₹{o.price}</span>
                </button>
              ))}
            </div>
            <div style={{marginTop:8,display:"flex",alignItems:"center",gap:12}}>
              <label className="settings-label" style={{margin:0,minWidth:120}}>Bonus free minutes:</label>
              <input className="input-name" type="number" min="0" max="60"
                style={{width:80}} value={free} onChange={e=>setFree(Number(e.target.value))}/>
            </div>
          </div>

          {/* Contact */}
          <div className="modal-section">
            <div className="modal-section-title">👤 Customer Info (optional)</div>
            <div className="detail-fields-grid">
              <input className="input-name" placeholder="📞 Phone" value={phone}
                onChange={e=>setPhone(e.target.value)} type="tel"/>
              <input className="input-name" placeholder="🏠 Address" value={addr}
                onChange={e=>setAddr(e.target.value)}/>
            </div>
            <input className="input-name" placeholder="🎯 Games Played" value={games}
              onChange={e=>setGames(e.target.value)} style={{marginTop:8}}/>
          </div>

          {/* Payment */}
          <div className="modal-section">
            <div className="modal-section-title">
              💳 Payment
              <span className="total-due-badge">Total Due: ₹{basePrice}</span>
            </div>
            <div className="split-pay-grid">
              <div className="split-pay-field">
                <label className="settings-label">💵 Cash Paid</label>
                <input className="input-name" type="number" min="0" placeholder="₹0"
                  value={cash} onChange={e=>setCash(e.target.value)}/>
              </div>
              <div className="split-pay-field">
                <label className="settings-label">📱 UPI Paid</label>
                <input className="input-name" type="number" min="0" placeholder="₹0"
                  value={upi} onChange={e=>setUpi(e.target.value)}/>
              </div>
            </div>
            <div className="split-pay-summary">
              <span>Paid: <strong style={{color:"var(--green)"}}>₹{totalPaid}</strong></span>
              {remaining > 0
                ? <span className="split-remaining">⚠ Due: <strong>₹{remaining}</strong></span>
                : totalPaid > 0
                  ? <span style={{color:"var(--green)",fontWeight:700}}>✅ Fully Paid</span>
                  : null}
            </div>
          </div>

          {/* Shutdown */}
          <div className="modal-section">
            <div className="modal-section-title">⏻ Auto-Shutdown after session</div>
            <div className="shutdown-presets">
              {[30,60,120,180,300].map(s=>(
                <button key={s}
                  className={`btn btn-shutdown-preset ${shutD===s?"selected":""}`}
                  onClick={()=>setShutD(s)}>
                  {s<60?`${s}s`:`${s/60}m`}
                </button>
              ))}
            </div>
          </div>

          <div className="form-actions">
            <button className="btn btn-start" style={{flex:2}} onClick={()=>onSave({
              durationMinutes:dur, freeMinutes:free,
              customerPhone:phone, customerAddress:addr, gamesPlayed:games,
              paymentCash:cashN, paymentUpi:upiN, shutdownDelay:shutD,
            })}>💾 Save & Apply</button>
            <button className="btn btn-secondary" onClick={onCancel}>Cancel</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ── Session Card ──────────────────────────────────────────────────────────────
function SessionCard({ session, type, settings, handlers }) {
  const { onQuickStart, onFullStart, onEditDetails, onAddTime, onReduceTime,
          onPause, onEnd, onToggleOnline, onShutdown } = handlers;

  const [localTime,       setLocalTime]       = useState(session.time_remaining||0);
  const [showQuick,       setShowQuick]       = useState(false);
  const [showEditModal,   setShowEditModal]   = useState(false);
  const [confirmEnd,      setConfirmEnd]      = useState(false);
  const [confirmShutdown, setConfirmShutdown] = useState(false);

  const si    = statusInfo(session, type);
  const isLow = session.status==="active" && localTime<=300 && localTime>0 && !session.is_paused;

  // A session is "needs-details" if it's active but payment is still fully pending (no cash/upi recorded)
  const needsDetails = session.status==="active" &&
    session.payment_status === "pending" &&
    !session.payment_cash && !session.payment_upi;

  useEffect(() => { setLocalTime(session.time_remaining||0); }, [session.time_remaining]);
  useEffect(() => {
    if (session.status!=="active"||session.is_paused) return;
    const iv = setInterval(()=>setLocalTime(t=>Math.max(0,t-1)),1000);
    return ()=>clearInterval(iv);
  },[session.status,session.is_paused,session.time_remaining]);

  // BUG FIX: "Start + Details" opens edit modal right after quick-starting
  const handleFullStart = (name, dur) => {
    setShowQuick(false);
    onFullStart(session.id, name, dur);
    setTimeout(() => setShowEditModal(true), 300);
  };

  const paidInfo = session.payment_mode && session.payment_mode !== "pending"
    ? session.payment_mode === "split"
      ? `💵₹${session.payment_cash||0} + 📱₹${session.payment_upi||0}`
      : session.payment_mode === "cash"
        ? `💵 Cash ₹${session.payment_amount||0}`
        : `📱 UPI ₹${session.payment_amount||0}`
    : null;

  const timerPct = session.session_duration > 0
    ? Math.min(100, (localTime / session.session_duration) * 100)
    : 0;

  return (
    <>
      {showQuick && (
        <QuickStartModal session={session} type={type} settings={settings}
          onQuickStart={(name,dur)=>{onQuickStart(session.id,name,dur); setShowQuick(false);}}
          onFullStart={handleFullStart}
          onCancel={()=>setShowQuick(false)} />
      )}
      {showEditModal && (
        <EditDetailsModal session={session} type={type} settings={settings}
          onSave={details=>{onEditDetails(session.id,details); setShowEditModal(false);}}
          onCancel={()=>setShowEditModal(false)} />
      )}

      <div className={`pc-card ${si.cls} ${isLow?"pc-card-pulse":""} ${type==="ps5"?"ps5-card":""} ${needsDetails?"card-needs-details":""}`}>
        {/* Header */}
        <div className="pc-card-header">
          <div className="pc-name-row">
            <span className="pc-icon">{si.icon}</span>
            <h3 className="pc-name">{session.name}</h3>
            <span className={`status-badge ${si.cls}`}>{si.label}</span>
            {session.status==="active" && payBadge(session.payment_status)}
          </div>
          <div className="pc-header-actions">
            {(session.status==="offline"||session.status==="online") && (
              <button className={`online-toggle ${session.status==="offline"?"btn-bring-online":"btn-take-offline"}`}
                onClick={()=>onToggleOnline(session.id, session.status)}>
                {session.status==="offline"?"⬆ Online":"⬇ Offline"}
              </button>
            )}
            {session.status!=="offline" && (
              confirmShutdown ? (
                <div className="shutdown-confirm-row">
                  <span className="shutdown-confirm-text">Shutdown?</span>
                  <button className="btn btn-shutdown-confirm"
                    onClick={()=>{onShutdown(session.id);setConfirmShutdown(false);}}>Yes</button>
                  <button className="btn btn-secondary" style={{padding:"3px 8px",fontSize:11}}
                    onClick={()=>setConfirmShutdown(false)}>No</button>
                </div>
              ) : (
                <button className="btn btn-shutdown" onClick={()=>setConfirmShutdown(true)}>⏻</button>
              )
            )}
          </div>
        </div>

        {/* Timer */}
        <div className={`pc-timer ${isLow?"timer-warning":""}`}>
          {session.status==="active" ? (
            <>
              <div className="timer-digits">{formatTime(localTime)}</div>
              {needsDetails && (
                <div className="quick-started-badge">⚡ Payment Pending — Fill Details</div>
              )}
              {session.customer_name && (
                <div className="customer-info-row">
                  <span className="customer-name">👤 {session.customer_name}</span>
                  {session.customer_phone&&<span className="customer-phone">📞 {session.customer_phone}</span>}
                </div>
              )}
              {session.games_played && (
                <div className="customer-phone">🎯 {session.games_played}</div>
              )}
              {paidInfo && (
                <div className="payment-tag">{paidInfo}</div>
              )}
              {session.canteen_charges > 0 && (
                <div className="canteen-charge-tag">
                  🛒 +₹{session.canteen_charges} canteen charged
                </div>
              )}
            </>
          ) : session.status==="online" ? (
            <div className="timer-idle">Ready</div>
          ) : (
            <div className="timer-idle">—</div>
          )}
        </div>

        {/* Progress bar */}
        {session.status==="active" && session.session_duration > 0 && (
          <div className="progress-track">
            <div className={`progress-fill ${isLow?"progress-low":""}`}
              style={{width:`${timerPct}%`}}/>
          </div>
        )}

        {/* Controls */}
        <div className="pc-controls">
          {session.status==="online" && (
            <button className="btn btn-start" style={{background:"linear-gradient(135deg,#f59e0b,#ef4444)"}} onClick={()=>setShowQuick(true)}>
              ⚡ Quick Start (Trial)
            </button>
          )}

          {session.status==="active" && (
            <>
              {/* BUG FIX: show fill-details button for pending sessions */}
              {needsDetails && (
                <button className="btn btn-fill-details" style={{width:"100%",marginBottom:6}}
                  onClick={()=>setShowEditModal(true)}>
                  📝 Fill Details & Payment
                </button>
              )}

              <div className="add-time-row">
                {ADD_OPTS.map(o=>(
                  <button key={o.v} className="btn btn-addtime"
                    onClick={()=>onAddTime(session.id,o.v)}>{o.l}</button>
                ))}
              </div>

              <div className="reduce-time-row">
                <span className="reduce-time-label">Reduce:</span>
                {REDUCE_OPTS.map(o=>(
                  <button key={o.v} className="btn btn-reducetime"
                    onClick={()=>onReduceTime(session.id,o.v)}>{o.l}</button>
                ))}
              </div>

              <div className="session-actions">
                <button className={`btn ${session.is_paused?"btn-resume":"btn-pause"}`}
                  onClick={()=>onPause(session.id,session.is_paused)}>
                  {session.is_paused?"▶ Resume":"⏸ Pause"}
                </button>
                {confirmEnd ? (
                  <div className="end-confirm-row" style={{display:"flex",gap:4,alignItems:"center"}}>
                    <span style={{fontSize:11,color:"var(--red)"}}>End?</span>
                    <button className="btn btn-end" style={{padding:"3px 10px"}}
                      onClick={()=>{onEnd(session.id);setConfirmEnd(false);}}>Yes</button>
                    <button className="btn btn-secondary" style={{padding:"3px 8px",fontSize:11}}
                      onClick={()=>setConfirmEnd(false)}>No</button>
                  </div>
                ) : (
                  <button className="btn btn-end" onClick={()=>setConfirmEnd(true)}>⏹ End</button>
                )}
                <button className="btn btn-secondary" style={{fontSize:12}}
                  onClick={()=>setShowEditModal(true)}>✎</button>
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

// ── Stats Bar ─────────────────────────────────────────────────────────────────
function StatsBar({ pcs, ps5Sessions, payments }) {
  const pcActive  = pcs.filter(p=>p.status==="active").length;
  const ps5Active = ps5Sessions.filter(p=>p.status==="active").length;
  const pcIdle    = pcs.filter(p=>p.status==="online").length;

  const todayTs  = new Date().setHours(0,0,0,0);
  const todayPay = payments.filter(p=>p.paid_at>=todayTs);
  const todayRev = todayPay.reduce((s,p)=>s+(p.amount||0),0);
  // BUG FIX: correctly sum cash and UPI from payment records
  const cashRev  = todayPay.reduce((s,p)=>s+(p.cash_amount??p.cash??(p.mode==="cash"?p.amount:0)??0),0);
  const upiRev   = todayPay.reduce((s,p)=>s+(p.upi_amount??p.upi??(p.mode==="upi"?p.amount:0)??0),0);

  const pendingPay = [...pcs,...ps5Sessions].filter(s=>
    s.status==="active" && (s.payment_status==="pending"||s.payment_status==="partial")
  );

  return (
    <div className="stats-bar">
      <div className="stat-item stat-active">
        <span className="stat-num">{pcActive+ps5Active}</span>
        <span className="stat-label">🔥 Active</span>
      </div>
      <div className="stat-item" style={{borderColor:"rgba(59,130,246,.3)"}}>
        <span className="stat-num" style={{color:"#3b82f6"}}>{pcActive}</span>
        <span className="stat-label">🖥 PC</span>
      </div>
      <div className="stat-item" style={{borderColor:"rgba(139,92,246,.3)"}}>
        <span className="stat-num" style={{color:"#8b5cf6"}}>{ps5Active}</span>
        <span className="stat-label">🎮 PS5</span>
      </div>
      <div className="stat-item stat-online">
        <span className="stat-num">{pcIdle}</span>
        <span className="stat-label">💤 Idle</span>
      </div>
      <div className="stat-item">
        <span className="stat-num">{todayPay.length}</span>
        <span className="stat-label">Sessions Today</span>
      </div>
      <div className="stat-item stat-revenue">
        <span className="stat-num">₹{todayRev}</span>
        <span className="stat-label">Revenue Today</span>
      </div>
      <div className="stat-item">
        <span className="stat-num" style={{fontSize:12}}>
          <span style={{color:"var(--green)"}}>💵₹{Math.round(cashRev)}</span>
          {" "}<span style={{color:"var(--blue)"}}>📱₹{Math.round(upiRev)}</span>
        </span>
        <span className="stat-label">Cash · UPI</span>
      </div>
      {pendingPay.length>0&&(
        <div className="stat-item" style={{borderColor:"rgba(239,68,68,.3)"}}>
          <span className="stat-num" style={{color:"var(--red)"}}>{pendingPay.length}</span>
          <span className="stat-label">⏳ Unpaid</span>
        </div>
      )}
    </div>
  );
}

// ── Board ─────────────────────────────────────────────────────────────────────
export default function SessionBoard({
  pcs, ps5Sessions, payments, settings,
  pcHandlers, ps5Handlers,
}) {
  const [view, setView] = useState("all");

  return (
    <div className="dashboard">
      <StatsBar pcs={pcs} ps5Sessions={ps5Sessions} payments={payments} />

      <div className="board-view-tabs">
        {[["all","All Sessions"],["pc","🖥 PCs Only"],["ps5","🎮 PS5 Only"]].map(([v,l])=>(
          <button key={v} className={`sales-pc-tab ${view===v?"active":""}`}
            onClick={()=>setView(v)}>{l}</button>
        ))}
      </div>

      {(view==="all"||view==="pc") && (
        <>
          {view==="all" && <div className="board-section-label">🖥 Gaming PCs</div>}
          <div className="pc-grid">
            {pcs.map(pc=>(
              <SessionCard key={pc.id} session={pc} type="pc" settings={settings}
                handlers={pcHandlers} />
            ))}
          </div>
        </>
      )}

      {(view==="all"||view==="ps5") && ps5Sessions.length > 0 && (
        <>
          {view==="all" && <div className="board-section-label" style={{marginTop:20}}>🎮 PS5 Consoles</div>}
          <div className="pc-grid" style={{marginTop:8}}>
            {ps5Sessions.map(ps5=>(
              <SessionCard key={ps5.id} session={ps5} type="ps5" settings={settings}
                handlers={ps5Handlers} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}