import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js';
import {getAuth, GoogleAuthProvider, onAuthStateChanged, signInWithPopup, signOut} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js';
import {doc, getFirestore, runTransaction} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js';

const response = (data, status = 200, tag) => Response.json(data, {
  status,
  headers: tag ? {ETag: tag} : {}
});
const initial = {products: [], moves: [], suppliers: []};
const authButton = document.getElementById('firebase-auth');
const configResponse = await fetch('/__/firebase/init.json', {cache:'no-store'});
if (!configResponse.ok) throw new Error('Configuração do Firebase indisponível.');
const app = initializeApp(await configResponse.json());
const auth = getAuth(app);
const db = getFirestore(app);
const meta = doc(db, 'estoque', 'central');
const chunk = (index) => doc(meta, 'partes', String(index));
const maxBytes = 8_000_000;
const chunkLength = 120_000;

onAuthStateChanged(auth, user => {
  authButton.hidden = false;
  authButton.textContent = user ? 'Sair' : 'Entrar com Google';
  authButton.onclick = async () => {
    authButton.disabled = true;
    try {
      if (user) await signOut(auth);
      else await signInWithPopup(auth, new GoogleAuthProvider());
    } catch {
      document.getElementById('sync-status').textContent = 'Não foi possível entrar. Verifique se o navegador permitiu a janela do Google.';
    } finally {
      authButton.disabled = false;
    }
  };
  window.dispatchEvent(new Event('rosa-auth'));
});

export async function request({method = 'GET', headers = {}, body} = {}) {
  await auth.authStateReady();
  if (!auth.currentUser) return response({error:'Entre com Google para acessar o estoque.'}, 401);
  try {
    if (method === 'GET') return await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(meta);
      if (!snapshot.exists()) return response(initial);
      const {count, revision} = snapshot.data();
      const parts = await Promise.all(Array.from({length:count}, (_, index) => transaction.get(chunk(index))));
      return response(JSON.parse(parts.map(part => part.data().text).join('')), 200, revision);
    });
    if (new TextEncoder().encode(body).length > maxBytes) {
      return response({error:'O estoque ultrapassou 8 MB. Nenhuma alteração foi gravada.'}, 413);
    }
    const parts = [];
    for (let start = 0; start < body.length;) {
      let end = Math.min(body.length, start + chunkLength);
      // Keep Unicode surrogate pairs together across Firestore documents.
      const last = body.charCodeAt(end - 1);
      if (end < body.length && last >= 0xd800 && last <= 0xdbff) end--;
      parts.push(body.slice(start, end));
      start = end;
    }
    const revision = crypto.randomUUID();
    const committed = await runTransaction(db, async transaction => {
      const snapshot = await transaction.get(meta);
      const current = snapshot.data();
      if (current ? current.revision !== headers['If-Match'] : headers['If-None-Match'] !== '*') return false;
      transaction.set(meta, {count:parts.length, revision});
      parts.forEach((text,index) => transaction.set(chunk(index), {text}));
      for(let index = parts.length; index < (current?.count ?? 0); index++) transaction.delete(chunk(index));
      return true;
    });
    return committed ? response({saved:true}, 200, revision) : response({error:'O estoque mudou em outro aparelho.'}, 409);
  } catch (error) {
    if (error.code === 'permission-denied') return response({error:'Esta conta Google não tem acesso ao estoque.'}, 403);
    return response({error:'Não foi possível conectar ao estoque. Confira a conexão e tente novamente.'}, 503);
  }
}
