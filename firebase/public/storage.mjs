import {initializeApp} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js';
import {getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js';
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

const loginForm = document.getElementById('firebase-login');
const loginError = document.getElementById('firebase-login-error');
let passwordSession = false;

onAuthStateChanged(auth, async user => {
  const token = user ? await user.getIdTokenResult().catch(() => null) : null;
  if (user !== auth.currentUser) return;
  passwordSession = token?.signInProvider === 'password';
  loginForm.hidden = passwordSession;
  authButton.hidden = !passwordSession;
  document.body.classList.toggle('firebase-locked', !passwordSession);
  if (user && !passwordSession) await signOut(auth).catch(() => {});
  window.dispatchEvent(new Event('rosa-auth'));
});

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  const submit = loginForm.querySelector('button');
  if (submit.disabled) return;
  submit.disabled = true;
  loginError.textContent = '';
  const {usuario, password} = loginForm.elements;
  const username = usuario.value.trim().toLowerCase();
  try {
    if (!/^[a-z0-9_]{3,32}$/.test(username)) {
      loginError.textContent = 'Digite um usuário de 3 a 32 caracteres, com letras, números ou sublinhado.';
      return;
    }
    await signInWithEmailAndPassword(auth, username + '@usuarios.rosa-estoque-textil.firebaseapp.com', password.value);
    loginForm.reset();
  } catch (error) {
    loginError.textContent = error.code === 'auth/operation-not-allowed'
      ? 'O acesso por e-mail e senha ainda precisa ser ativado.'
      : error.code === 'auth/network-request-failed'
        ? 'Falha de conexão. Tente novamente.'
        : error.code === 'auth/too-many-requests'
          ? 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.'
          : 'Usuário ou senha inválidos.';
  } finally {
    submit.disabled = false;
  }
});

authButton.addEventListener('click', async () => {
  authButton.disabled = true;
  try {
    await signOut(auth);
    window.location.reload();
  } catch {
    document.getElementById('sync-status').textContent = 'Não foi possível sair. Tente novamente.';
    authButton.disabled = false;
  }
});

export async function request({method = 'GET', headers = {}, body} = {}) {
  await auth.authStateReady();
  const token = await auth.currentUser?.getIdTokenResult().catch(() => null);
  if (token?.signInProvider !== 'password') {
    return response({error:'Entre com usuário e senha para acessar o estoque.'}, 401);
  }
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
