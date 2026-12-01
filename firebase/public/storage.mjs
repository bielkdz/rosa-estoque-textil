import {deleteApp, initializeApp} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js';
import {createUserWithEmailAndPassword, getAuth, initializeAuth, inMemoryPersistence, onAuthStateChanged, signInWithEmailAndPassword, signOut} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js';
import {collection, deleteDoc, doc, getDocFromServer, getDocsFromServer, getFirestore, runTransaction, setDoc} from 'https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js';

const response = (data, status = 200, tag) => Response.json(data, {
  status,
  headers: tag ? {ETag: tag} : {}
});
const initial = {products: [], moves: [], suppliers: []};
const authButton = document.getElementById('firebase-auth');
const configResponse = await fetch('/__/firebase/init.json', {cache:'no-store'});
if (!configResponse.ok) throw new Error('Configuração do Firebase indisponível.');
const config = await configResponse.json();
const app = initializeApp(config);
const auth = getAuth(app);
const db = getFirestore(app);
const meta = doc(db, 'estoque', 'central');
const chunk = (index) => doc(meta, 'partes', String(index));
const maxBytes = 8_000_000;
const chunkLength = 120_000;

const loginForm = document.getElementById('firebase-login');
const loginError = document.getElementById('firebase-login-error');
const loginStatus = document.getElementById('access-status');
const loginSubmit = document.getElementById('login-submit');
const passwordInput = document.getElementById('access-password');
const passwordToggle = document.getElementById('toggle-password');
function showPassword(visible) {
  passwordInput.type = visible ? 'text' : 'password';
  passwordToggle.textContent = visible ? 'Ocultar' : 'Mostrar';
  passwordToggle.setAttribute('aria-label', visible ? 'Ocultar senha' : 'Mostrar senha');
}
showPassword(false);
passwordToggle.addEventListener('click', () => showPassword(passwordInput.type === 'password'));
let passwordSession = false;
const adminUid = 'kR50JSsrrHQJQAvTBfbxrs7xM843';
const accountEmail = username => username + '@usuarios.rosa-estoque-textil.firebaseapp.com';
const members = collection(db, 'usuariosEstoque');
const manageButton = document.getElementById('manage-users');
const usersDialog = document.getElementById('users-dialog');
const usersForm = document.getElementById('create-user');
const usersStatus = document.getElementById('users-status');
const usersSync = document.getElementById('sync-users');
const usersList = document.getElementById('users-list');
let managing = false;

onAuthStateChanged(auth, async user => {
  const token = user ? await user.getIdTokenResult().catch(() => null) : null;
  if (user !== auth.currentUser) return;
  const hasPassword = token?.signInProvider === 'password';
  const allowed = hasPassword && (user.uid === adminUid ||
    await getDocFromServer(doc(members, user.uid)).then(member => member.exists()).catch(() => false));
  if (user !== auth.currentUser) return;
  passwordSession = allowed;
  loginForm.hidden = passwordSession;
  loginStatus.hidden = true;
  authButton.hidden = !passwordSession;
  manageButton.hidden = !canResetStock();
  document.body.classList.toggle('stock-admin',canResetStock());
  if (manageButton.hidden && usersDialog.open) usersDialog.close();
  document.body.classList.toggle('firebase-locked', !passwordSession);
  if (user && !passwordSession) {
    if (hasPassword) loginError.textContent = 'Esta conta ainda não tem acesso ao estoque.';
    await signOut(auth).catch(() => {});
  }
  window.dispatchEvent(new Event('rosa-auth'));
});

loginForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (loginSubmit.disabled) return;
  loginSubmit.disabled = true;
  loginSubmit.textContent = 'Entrando…';
  loginForm.setAttribute('aria-busy','true');
  loginError.textContent = '';
  const {usuario, password} = loginForm.elements;
  const username = usuario.value.trim().toLowerCase();
  try {
    if (!/^[a-z0-9_]{3,32}$/.test(username)) {
      loginError.textContent = 'Digite um usuário de 3 a 32 caracteres, com letras, números ou sublinhado.';
      return;
    }
    await signInWithEmailAndPassword(auth, accountEmail(username), password.value);
    loginForm.reset();
    showPassword(false);
  } catch (error) {
    loginError.textContent = error.code === 'auth/operation-not-allowed'
      ? 'O acesso por e-mail e senha ainda precisa ser ativado.'
      : error.code === 'auth/network-request-failed'
        ? 'Falha de conexão. Tente novamente.'
        : error.code === 'auth/too-many-requests'
          ? 'Muitas tentativas. Aguarde um pouco antes de tentar de novo.'
          : 'Usuário ou senha inválidos.';
  } finally {
    loginSubmit.disabled = false;
    loginSubmit.textContent = 'Entrar';
    loginForm.removeAttribute('aria-busy');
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

async function loadMembers() {
  const snapshot = await getDocsFromServer(members);
  const entries = [...snapshot.docs].sort((a,b) => a.data().username.localeCompare(b.data().username, 'pt-BR'));
  usersList.replaceChildren(...entries.map(member => {
    const row = document.createElement('li');
    const name = document.createElement('span');
    const remove = document.createElement('button');
    name.textContent = member.data().username;
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = 'Remover acesso';
    remove.setAttribute('aria-label', 'Remover acesso de ' + name.textContent);
    remove.addEventListener('click', async () => {
      if (managing || !window.confirm('Remover o acesso ao estoque de '+name.textContent+'?')) return;
      managing = true;
      remove.disabled = true;
      try {
        await deleteDoc(member.ref);
        row.remove();
        usersStatus.textContent = 'Acesso removido.';
      } catch {
        usersStatus.textContent = 'Não foi possível remover o acesso.';
      } finally {
        managing = false;
        remove.disabled = false;
      }
    });
    row.append(name,remove);
    return row;
  }));
}
async function refreshMembers() {
  if (managing || !passwordSession || auth.currentUser?.uid !== adminUid) return;
  managing = true;
  usersSync.disabled = true;
  usersSync.textContent = 'Sincronizando…';
  usersStatus.textContent = 'Consultando a lista de usuários…';
  try {
    await loadMembers();
    usersForm.hidden = false;
    const time = new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
    usersStatus.textContent = `Usuários atualizados às ${time}.`;
  } catch (error) {
    usersStatus.textContent = error.code === 'permission-denied'
      ? 'Não foi possível acessar a lista. Confira as regras de usuários.'
      : 'Não foi possível sincronizar os usuários. Tente novamente.';
  } finally {
    managing = false;
    usersSync.disabled = false;
    usersSync.textContent = 'Sincronizar';
  }
}
manageButton.addEventListener('click', () => {
  if (managing || !passwordSession || auth.currentUser?.uid !== adminUid) return;
  usersForm.hidden = true;
  usersList.replaceChildren();
  usersDialog.showModal();
  refreshMembers();
});
usersSync.addEventListener('click', refreshMembers);
document.getElementById('close-users').addEventListener('click', () => usersDialog.close());
usersForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (managing || !passwordSession || auth.currentUser?.uid !== adminUid) return;
  const username = usersForm.elements.username.value.trim().toLowerCase();
  const password = usersForm.elements.password.value;
  if (username === 'admin' || !/^[a-z0-9_]{3,32}$/.test(username)) {
    usersStatus.textContent = 'Escolha um nome de 3 a 32 caracteres. O nome admin é reservado.';
    return;
  }
  managing = true;
  const submit = usersForm.querySelector('button');
  submit.disabled = true;
  usersStatus.textContent = 'Salvando…';
  let secondary;
  let authorized = false;
  try {
    secondary = initializeApp(config, 'cadastro-'+crypto.randomUUID());
    const registration = initializeAuth(secondary, {persistence: inMemoryPersistence});
    let credential;
    try {
      credential = await createUserWithEmailAndPassword(registration, accountEmail(username), password);
    } catch (error) {
      if (error.code !== 'auth/email-already-in-use') throw error;
      credential = await signInWithEmailAndPassword(registration, accountEmail(username), password);
    }
    const member = doc(members, credential.user.uid);
    await setDoc(member, {username});
    authorized = true;
    usersForm.reset();
    await loadMembers();
    usersStatus.textContent = 'Usuário autorizado a acessar o estoque.';
  } catch (error) {
    usersStatus.textContent = authorized
      ? 'Usuário autorizado. Reabra a tela para atualizar a lista.'
      : error.code === 'permission-denied'
        ? 'O acesso não foi salvo. Confira as regras e repita com o mesmo usuário e senha.'
        : error.code?.startsWith('auth/') && error.code !== 'auth/network-request-failed'
          ? 'Confira se o nome já está em uso ou se a senha atende às regras do Firebase.'
          : 'Não foi possível concluir. Tente novamente com o mesmo usuário e senha.';
  } finally {
    if (secondary) await deleteApp(secondary).catch(() => {});
    managing = false;
    submit.disabled = false;
  }
});

export function canResetStock() {
  return passwordSession && auth.currentUser?.uid === adminUid;
}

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
