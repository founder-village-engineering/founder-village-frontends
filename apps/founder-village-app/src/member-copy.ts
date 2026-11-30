import type { Screen } from "./screens";

const en = {
  navigation: "App navigation",
  menu: "Menu",
  closeMenu: "Close menu",
  signIn: "Sign in",
  signOut: "Sign out",
  signInToContinue: "Sign in to continue",
  opening: "Opening Founder Village…",
  openingScreen: (screen: string) => `Opening ${screen.toLowerCase()}…`,
  signInFailed: "Sign-in could not be completed. Try again.",
  sessionExpired: "Your session expired. Sign in again.",
  signOutFailed: "Could not clear the saved session. Reload to try again.",
  signInUnavailable: "Sign-in is unavailable in this environment.",
  deleteTitle: "Delete your member profile",
  deletePrompt: "Sign in to remove your directory profile and contact details.",
  createAccount: "Create free account",
  welcomeStart: "Good things",
  welcomeEnd: "grow together.",
  welcome:
    "Meet your community, manage your membership, and find the Founder Village workspaces you use.",
  settings: "Settings",
  methods: "Sign-in methods",
  methodsDescription:
    "Connect Google and a Solana wallet here. Either method opens this same Founder Village account.",
  loadingMethods: "Checking your sign-in methods…",
  methodsError: "Could not check your sign-in methods. Try again.",
  linkFailed:
    "We could not connect that sign-in method. Confirm which Founder Village account you’re using and try again.",
  connected: "Connected",
  unavailable: "Unavailable",
  google: "Google",
  solana: "Solana wallet",
  connectGoogle: "Connect Google",
  connectSolana: "Connect a Solana wallet",
  retry: "Try again",
  nav: {
    home: "Home",
    directory: "Directory",
    membership: "Membership",
    deliveries: "Food deliveries",
    engineering: "Engineering",
    chats: "Bot chats",
    profile: "Profile",
    settings: "Settings",
  } satisfies Record<Screen, string>,
};

export type Locale = "pt-BR" | "en";
export type MemberCopy = typeof en;

export const memberCopy: Record<Locale, MemberCopy> = {
  en,
  "pt-BR": {
    navigation: "Navegação do aplicativo",
    menu: "Menu",
    closeMenu: "Fechar menu",
    signIn: "Entrar",
    signOut: "Sair",
    signInToContinue: "Entre para continuar",
    opening: "Abrindo o Founder Village…",
    openingScreen: (screen) => `Abrindo ${screen.toLowerCase()}…`,
    signInFailed: "Não foi possível entrar. Tente novamente.",
    sessionExpired: "Sua sessão expirou. Entre novamente.",
    signOutFailed:
      "Não foi possível limpar a sessão salva. Recarregue para tentar novamente.",
    signInUnavailable: "Não é possível entrar neste ambiente.",
    deleteTitle: "Excluir seu perfil de membro",
    deletePrompt:
      "Entre para remover seu perfil do diretório e excluir seus dados de contato.",
    createAccount: "Criar conta gratuita",
    welcomeStart: "Juntos, fazemos",
    welcomeEnd: "boas ideias crescerem.",
    welcome:
      "Conheça a comunidade, gerencie seu plano e acesse seus espaços de trabalho no Founder Village.",
    settings: "Configurações",
    methods: "Métodos de acesso",
    methodsDescription:
      "Conecte sua conta do Google e uma carteira Solana aqui. Você pode usar qualquer um dos dois métodos para acessar a mesma conta no Founder Village.",
    loadingMethods: "Verificando seus métodos de acesso…",
    methodsError:
      "Não foi possível verificar seus métodos de acesso. Tente novamente.",
    linkFailed:
      "Não foi possível conectar esse método de acesso. Confirme qual conta do Founder Village você está usando e tente novamente.",
    connected: "Conectado",
    unavailable: "Indisponível",
    google: "Google",
    solana: "Carteira Solana",
    connectGoogle: "Conectar conta do Google",
    connectSolana: "Conectar carteira Solana",
    retry: "Tentar novamente",
    nav: {
      home: "Início",
      directory: "Diretório",
      membership: "Plano",
      deliveries: "Pedidos de comida",
      engineering: "Engenharia",
      chats: "Conversas com bots",
      profile: "Perfil",
      settings: "Configurações",
    },
  },
};
