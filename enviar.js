/* LDS (Nodo Sistemas) · avisos con la app CERRADA.
   Mismo método que Lª S Mando: cron-job.org lo hace correr CADA MINUTO (y GitHub cada 15 min como respaldo)
   y Firebase Cloud Messaging (gratis) los lleva al celular.
   Diferencia para que siga gratis con muchos usuarios: NO lee a cada usuario.
   Lee solo las alarmas que tocan ahora ("usuarios/{uid}/alarmas", campo t = hora exacta), las manda y las borra.
   Prepara también las del minuto siguiente y las envía justo cuando ese minuto empieza. */
const admin = require("firebase-admin");
admin.initializeApp({ credential: admin.credential.cert(JSON.parse(process.env.FIREBASE_SA_LDS)) });
const db = admin.firestore(), fcm = admin.messaging();

const VENTANA = 40 * 60e3; // una alarma de hace más de 40 min ya no se manda (solo se borra)
const espera = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const INICIO = Date.now();
const PROXIMO = Math.ceil((INICIO + 1000) / 60000) * 60000; // cuando empieza el minuto siguiente

(async () => {
  const snap = await db.collectionGroup("alarmas").where("t", "<=", PROXIMO).orderBy("t").limit(2000).get();
  const equipos = {}; // uid → [[idEquipo, token]] (se lee una vez por persona)
  const ya = [], luego = [], viejas = [];
  for (const doc of snap.docs) {
    const a = doc.data(), padre = doc.ref.parent.parent; if (!padre) continue;
    if (typeof a.t !== "number" || a.t < INICIO - VENTANA) { viejas.push(doc.ref); continue; }
    if (!equipos[padre.id]) {
      const u = await padre.get(), push = (u.exists && u.data().push) || {};
      equipos[padre.id] = Object.entries(push).filter(([, v]) => v && v.token).map(([id, v]) => [id, v.token]);
    }
    (a.t > INICIO ? luego : ya).push({ ref: doc.ref, uref: padre, a });
  }
  let enviados = 0;
  async function enviar(lista) {
    await Promise.all(lista.map(async ({ ref, uref, a }) => {
      for (const [id, token] of equipos[uref.id] || []) {
        try {
          await fcm.send({ token, data: { title: a.titulo || "LDS", body: a.cuerpo || "", tag: a.tag || ref.id, url: "./" }, webpush: { headers: { Urgency: "high", TTL: "1800" } } });
          enviados++;
        } catch (e) {
          if (/registration-token-not-registered|invalid-registration-token/.test(e.code || "")) await uref.update({ ["push." + id]: admin.firestore.FieldValue.delete() }).catch(() => {}); // equipo que ya no existe
          else console.error("Error al enviar:", e.code || e.message);
        }
      }
      await ref.delete().catch(() => {});
    }));
  }
  await enviar(ya);
  await Promise.all(viejas.map((r) => r.delete().catch(() => {})));
  if (luego.length) { await espera(PROXIMO - Date.now()); await enviar(luego); }
  console.log(`Listo. Alarmas leídas: ${snap.size} · avisos enviados: ${enviados} (${luego.length} a la hora exacta del minuto siguiente)`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
