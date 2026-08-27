// Configuração do projeto Firebase.
//
// Pegue estes valores em: console.firebase.google.com > seu projeto >
// Configurações do projeto > Seus aplicativos > App da Web > Configuração do SDK.
//
// Estas chaves são públicas por natureza, e quem abre o site consegue lê-las.
// Quem protege os dados é o firestore.rules, que só libera leitura e escrita
// para o UID autorizado. Sem regra correta, o banco fica aberto.

export const firebaseConfig = {
  apiKey: "AIzaSyCFuufH2_QUZV9gPOnmKgX7O50v9apY1js",
  authDomain: "contas-ef18f.firebaseapp.com",
  projectId: "contas-ef18f",
  storageBucket: "contas-ef18f.firebasestorage.app",
  messagingSenderId: "141737065669",
  appId: "1:141737065669:web:237cd971fdb9ca646384ac",
};

// Primeiro mês do controle. A lista de meses vai daqui até dois meses à
// frente do mês corrente, então a virada do ano acontece sozinha.
export const MES_INICIO = "2024-08";
