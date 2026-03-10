import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { 
  MessageCircle, 
  Search, 
  Send, 
  LogOut, 
  User, 
  Hash, 
  Smile, 
  ArrowLeft,
  Star,
  Globe,
  Languages,
  MoreVertical,
  Camera,
  Plus,
  Filter,
  Bot,
  Users,
  MapPin,
  AlertCircle
} from 'lucide-react';
import { GoogleGenAI } from "@google/genai";
import EmojiPicker, { EmojiClickData, Theme } from 'emoji-picker-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { auth, db } from './firebase';
import { 
  signInWithPopup, 
  GoogleAuthProvider, 
  onAuthStateChanged, 
  signOut,
  User as FirebaseUser
} from 'firebase/auth';
import { 
  collection, 
  query, 
  where, 
  onSnapshot, 
  addDoc, 
  setDoc, 
  doc, 
  serverTimestamp, 
  orderBy, 
  limit,
  getDocs,
  Timestamp,
  getDoc
} from 'firebase/firestore';

import { io, Socket } from 'socket.io-client';

// --- Gemini Setup ---
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

// --- Socket.io Setup ---
const socket: Socket = io();

// --- Utility ---
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// --- Types ---
enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  }
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const ErrorBoundary = ({ children }: { children: React.ReactNode }) => {
  const [hasError, setHasError] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    const handleError = (event: ErrorEvent) => {
      const message = event.error?.message || event.message || '';
      if (message.includes('Firestore Error')) {
        setHasError(true);
        try {
          const jsonStr = message.replace('Firestore Error: ', '');
          const info = JSON.parse(jsonStr);
          setErrorMsg(`Database error during ${info.operationType}. Please check permissions.`);
        } catch {
          setErrorMsg('A database error occurred.');
        }
      }
    };
    window.addEventListener('error', handleError);
    return () => window.removeEventListener('error', handleError);
  }, []);

  if (hasError) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50">
        <div className="bg-white p-8 rounded-3xl shadow-xl max-w-md w-full text-center border border-red-100">
          <AlertCircle className="w-16 h-16 text-red-500 mx-auto mb-4" />
          <h2 className="text-2xl font-bold text-slate-900 mb-2">Something went wrong</h2>
          <p className="text-slate-500 mb-6">{errorMsg}</p>
          <Button onClick={() => window.location.reload()} variant="primary" className="w-full">
            Reload Application
          </Button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
};

type Screen = 'login' | 'interest_input' | 'community' | 'rooms' | 'messages' | 'profile' | 'matching' | 'chat' | 'exit';

interface ChatRoom {
  id: string;
  name: string;
  description: string;
  members: number;
  icon: string;
  category: string;
  isPermanent?: boolean;
}

interface Conversation {
  id: string;
  partner: UserData;
  lastMessage: string;
  timestamp: string;
  unreadCount: number;
}

interface Message {
  id: string;
  senderId: string;
  senderName: string;
  text: string;
  timestamp: string;
}

interface UserData {
  uid: string;
  name: string;
  email?: string;
  isGuest: boolean;
  skills: string[]; // Skills they can teach
  interests: string[]; // Skills they want to learn
  bio: string;
  avatar: string;
  nativeLang: string;
  status?: 'online' | 'offline';
  location?: { lat: number; lng: number };
}

// --- Components ---

const Button = ({ 
  children, 
  onClick, 
  variant = 'primary', 
  className,
  disabled,
  id
}: { 
  children: React.ReactNode; 
  onClick?: () => void; 
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'white';
  className?: string;
  disabled?: boolean;
  id?: string;
}) => {
  const variants = {
    primary: 'bg-blue-500 text-white hover:bg-blue-600 shadow-md',
    secondary: 'bg-slate-100 text-slate-700 hover:bg-slate-200',
    outline: 'border border-slate-200 text-slate-600 hover:bg-slate-50',
    ghost: 'text-slate-500 hover:text-slate-800 hover:bg-slate-100',
    white: 'bg-white text-blue-500 hover:bg-blue-50'
  };

  return (
    <button
      id={id}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'px-6 py-3 rounded-full font-semibold transition-all active:scale-95 disabled:opacity-50 disabled:pointer-events-none flex items-center justify-center gap-2',
        variants[variant],
        className
      )}
    >
      {children}
    </button>
  );
};

const Badge = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <span className={cn("px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider", className)}>
    {children}
  </span>
);

// --- Constants ---
const UI_STRINGS: Record<string, any> = {
  English: {
    heroTitle: "Learn anything from anyone",
    heroSubtitle: "Join the world's largest skill-sharing community",
    getStartedGoogle: "Get Started with Google",
    signUpEmail: "Sign up with Email",
    exploreAsGuest: "Explore as Guest",
    explore: "Explore",
    messages: "Messages",
    profile: "Profile",
    findPartner: "Find Partner",
    filters: "Filters",
    searchPlaceholder: "Search skills, interests, names...",
    aboutMe: "About Me",
    logout: "Logout",
    nativeLanguage: "Native Language",
    skills: "Skills",
    interests: "Interests",
    save: "Save",
    cancel: "Cancel",
    findingPeople: "Finding people...",
    matchingSubtitle: "Matching you with someone interested in",
    greatChat: "Great chat!",
    rateConversation: "Rate your conversation with",
    backToCommunity: "Back to Community",
    whatToTalkAbout: "What do you want to talk about now?",
    tellUsInterest: "Tell us your interest and we'll find the perfect partner for you.",
    trendingTopics: "Trending Topics",
    findPeople: "Find People",
    typeMessage: "Type a message...",
    lastSeen: "Last seen today at",
    today: "Today",
    noMessages: "No messages yet",
    startConversation: "Start a conversation with someone from the community!",
    browseCommunity: "Browse Community",
    edit: "Edit",
    bio: "Bio",
    skillsComma: "Skills (comma separated)",
    interestsComma: "Interests (comma separated)",
    verifiedMember: "Verified Member",
    guestUser: "Guest User",
    languageSettings: "Language Settings",
    myReviews: "My Reviews",
    rooms: "Rooms",
    aiAssistant: "AI Assistant",
    askAI: "Ask AI",
    aiThinking: "AI is thinking...",
    joinRoom: "Join Room",
    activeRooms: "Active Rooms",
    createRoom: "Create Room",
    roomName: "Room Name",
    roomDescription: "Description",
    roomType: "Room Type",
    permanent: "Permanent",
    temporary: "Temporary",
    create: "Create",
    nearby: "Nearby",
    distance: "Distance",
    km: "km",
    enableLocation: "Enable Location",
  },
  Arabic: {
    heroTitle: "تعلم أي شيء من أي شخص",
    heroSubtitle: "انضم إلى أكبر مجتمع لمشاركة المهارات في العالم",
    getStartedGoogle: "ابدأ مع جوجل",
    signUpEmail: "سجل بالبريد الإلكتروني",
    exploreAsGuest: "استكشف كضيف",
    explore: "استكشاف",
    messages: "الرسائل",
    profile: "الملف الشخصي",
    findPartner: "البحث عن شريك",
    filters: "تصفية",
    searchPlaceholder: "ابحث عن المهارات، الاهتمامات، الأسماء...",
    aboutMe: "عني",
    logout: "تسجيل الخروج",
    nativeLanguage: "اللغة الأم",
    skills: "المهارات",
    interests: "الاهتمامات",
    save: "حفظ",
    cancel: "إلغاء",
    findingPeople: "جاري البحث عن أشخاص...",
    matchingSubtitle: "نطابقك مع شخص مهتم بـ",
    greatChat: "محادثة رائعة!",
    rateConversation: "قيم محادثتك مع",
    backToCommunity: "العودة إلى المجتمع",
    whatToTalkAbout: "عن ماذا تريد أن تتحدث الآن؟",
    tellUsInterest: "أخبرنا باهتمامك وسنجد لك الشريك المثالي.",
    trendingTopics: "المواضيع الشائعة",
    findPeople: "ابحث عن أشخاص",
    typeMessage: "اكتب رسالة...",
    lastSeen: "آخر ظهور اليوم في",
    today: "اليوم",
    noMessages: "لا توجد رسائل بعد",
    startConversation: "ابدأ محادثة مع شخص من المجتمع!",
    browseCommunity: "تصفح المجتمع",
    edit: "تعديل",
    bio: "السيرة الذاتية",
    skillsComma: "المهارات (مفصولة بفاصلة)",
    interestsComma: "الاهتمامات (مفصولة بفاصلة)",
    verifiedMember: "عضو موثق",
    guestUser: "مستخدم ضيف",
    languageSettings: "إعدادات اللغة",
    myReviews: "تقييماتي",
    rooms: "الغرف",
    aiAssistant: "مساعد الذكاء الاصطناعي",
    askAI: "اسأل الذكاء الاصطناعي",
    aiThinking: "الذكاء الاصطناعي يفكر...",
    joinRoom: "انضم للغرفة",
    activeRooms: "الغرف النشطة",
    createRoom: "إنشاء غرفة",
    roomName: "اسم الغرفة",
    roomDescription: "الوصف",
    roomType: "نوع الغرفة",
    permanent: "دائمة",
    temporary: "مؤقتة",
    create: "إنشاء",
    nearby: "بالقرب مني",
    distance: "المسافة",
    km: "كم",
    enableLocation: "تفعيل الموقع",
  },
  Spanish: {
    heroTitle: "Aprende cualquier cosa de cualquier persona",
    heroSubtitle: "Únete a la comunidad de intercambio de habilidades más grande del mundo",
    getStartedGoogle: "Comenzar con Google",
    signUpEmail: "Registrarse con correo electrónico",
    exploreAsGuest: "Explorar como invitado",
    explore: "Explorar",
    messages: "Mensajes",
    profile: "Perfil",
    findPartner: "Buscar compañero",
    filters: "Filtros",
    searchPlaceholder: "Buscar habilidades, intereses, nombres...",
    aboutMe: "Sobre mí",
    logout: "Cerrar sesión",
    nativeLanguage: "Idioma nativo",
    skills: "Habilidades",
    interests: "Intereses",
    save: "Guardar",
    cancel: "Cancelar",
    findingPeople: "Buscando personas...",
    matchingSubtitle: "Emparejándote con alguien interesado en",
    greatChat: "¡Gran charla!",
    rateConversation: "Califica tu conversación con",
    backToCommunity: "Volver a la comunidad",
    whatToTalkAbout: "¿De qué quieres hablar ahora?",
    tellUsInterest: "Cuéntanos tu interés y encontraremos al compañero perfecto para ti.",
    trendingTopics: "Temas de tendencia",
    findPeople: "Buscar personas",
    typeMessage: "Escribe un mensaje...",
    lastSeen: "Visto por última vez hoy a las",
    today: "Hoy",
    noMessages: "No hay mensajes todavía",
    startConversation: "¡Inicia una conversación con alguien de la comunidad!",
    browseCommunity: "Explorar comunidad",
    edit: "Editar",
    bio: "Biografía",
    skillsComma: "Habilidades (separadas por comas)",
    interestsComma: "Intereses (separados por comas)",
    verifiedMember: "Miembro verificado",
    guestUser: "Usuario invitado",
    languageSettings: "Ajustes de idioma",
    myReviews: "Mis reseñas",
  },
  French: {
    heroTitle: "Apprenez n'importe quoi de n'importe qui",
    heroSubtitle: "Rejoignez la plus grande communauté de partage de compétences au monde",
    getStartedGoogle: "Commencer avec Google",
    signUpEmail: "S'inscrire par e-mail",
    exploreAsGuest: "Explorer en tant qu'invité",
    explore: "Explorer",
    messages: "Messages",
    profile: "Profil",
    findPartner: "Trouver un partenaire",
    filters: "Filtres",
    searchPlaceholder: "Rechercher des compétences, intérêts, noms...",
    aboutMe: "À propos de moi",
    logout: "Se déconnecter",
    nativeLanguage: "Langue maternelle",
    skills: "Compétences",
    interests: "Intérêts",
    save: "Enregistrer",
    cancel: "Annuler",
    findingPeople: "Recherche de personnes...",
    matchingSubtitle: "Mise en relation avec quelqu'un intéressé par",
    greatChat: "Super discussion !",
    rateConversation: "Évaluez votre conversation avec",
    backToCommunity: "Retour à la communauté",
    whatToTalkAbout: "De quoi voulez-vous parler maintenant ?",
    tellUsInterest: "Dites-nous ce qui vous intéresse et nous trouverons le partenaire idéal pour vous.",
    trendingTopics: "Sujets tendances",
    findPeople: "Trouver des personnes",
    typeMessage: "Tapez un message...",
    lastSeen: "Vu pour la dernière fois aujourd'hui à",
    today: "Aujourd'hui",
    noMessages: "Pas encore de messages",
    startConversation: "Commencez une conversation avec quelqu'un de la communauté !",
    browseCommunity: "Parcourir la communauté",
    edit: "Modifier",
    bio: "Bio",
    skillsComma: "Compétences (séparées par des virgules)",
    interestsComma: "Intérêts (séparés par des virgules)",
    verifiedMember: "Membre vérifié",
    guestUser: "Utilisateur invité",
    languageSettings: "Paramètres de langue",
    myReviews: "Mes avis",
  },
  German: {
    heroTitle: "Lerne alles von jedem",
    heroSubtitle: "Tritt der weltweit größten Community zum Wissensaustausch bei",
    getStartedGoogle: "Mit Google starten",
    signUpEmail: "Mit E-Mail registrieren",
    exploreAsGuest: "Als Gast erkunden",
    explore: "Erkunden",
    messages: "Nachrichten",
    profile: "Profil",
    findPartner: "Partner finden",
    filters: "Filter",
    searchPlaceholder: "Suche nach Fähigkeiten, Interessen, Namen...",
    aboutMe: "Über mich",
    logout: "Abmelden",
    nativeLanguage: "Muttersprache",
    skills: "Fähigkeiten",
    interests: "Interessen",
    save: "Speichern",
    cancel: "Abbrechen",
    findingPeople: "Suche nach Personen...",
    matchingSubtitle: "Wir bringen dich mit jemandem zusammen, der sich interessiert für",
    greatChat: "Toller Chat!",
    rateConversation: "Bewerte dein Gespräch mit",
    backToCommunity: "Zurück zur Community",
    whatToTalkAbout: "Worüber möchtest du jetzt sprechen?",
    tellUsInterest: "Sag uns, was dich interessiert, und wir finden den perfetten Partner für dich.",
    trendingTopics: "Angesagte Themen",
    findPeople: "Personen finden",
    typeMessage: "Nachricht schreiben...",
    lastSeen: "Zuletzt heute gesehen um",
    today: "Heute",
    noMessages: "Noch keine Nachrichten",
    startConversation: "Beginne ein Gespräch mit jemandem aus der Community!",
    browseCommunity: "Community durchsuchen",
    edit: "Bearbeiten",
    bio: "Bio",
    skillsComma: "Fähigkeiten (kommagetrennt)",
    interestsComma: "Interessen (kommagetrennt)",
    verifiedMember: "Verifiziertes Mitglied",
    guestUser: "Gastbenutzer",
    languageSettings: "Spracheinstellungen",
    myReviews: "Meine Bewertungen",
  },
  Japanese: {
    heroTitle: "誰からでも何でも学べる",
    heroSubtitle: "世界最大のスキル共有コミュニティに参加しよう",
    getStartedGoogle: "Googleで始める",
    signUpEmail: "メールで登録",
    exploreAsGuest: "ゲストとして探索",
    explore: "探索",
    messages: "メッセージ",
    profile: "プロフィール",
    findPartner: "パートナーを探す",
    filters: "フィルター",
    searchPlaceholder: "スキル、興味、名前を検索...",
    aboutMe: "自己紹介",
    logout: "ログアウト",
    nativeLanguage: "母国語",
    skills: "スキル",
    interests: "興味",
    save: "保存",
    cancel: "キャンセル",
    findingPeople: "人を探しています...",
    matchingSubtitle: "あなたを次のことに興味がある人とマッチングします：",
    greatChat: "素晴らしいチャットでした！",
    rateConversation: "との会話を評価してください",
    backToCommunity: "コミュニティに戻る",
    whatToTalkAbout: "今、何について話したいですか？",
    tellUsInterest: "興味のあることを教えてください。ぴったりのパートナーを見つけます。",
    trendingTopics: "トレンドトピック",
    findPeople: "人を探す",
    typeMessage: "メッセージを入力...",
    lastSeen: "最終ログイン：今日",
    today: "今日",
    noMessages: "まだメッセージはありません",
    startConversation: "コミュニティの誰かと会話を始めましょう！",
    browseCommunity: "コミュニティを閲覧",
    edit: "編集",
    bio: "自己紹介",
    skillsComma: "スキル（カンマ区切り）",
    interestsComma: "興味（カンマ区切り）",
    verifiedMember: "認証済みメンバー",
    guestUser: "ゲストユーザー",
    languageSettings: "言語設定",
    myReviews: "マイレビュー",
  }
};

export default function App() {
  const getDeviceLanguage = () => {
    const lang = navigator.language || (navigator as any).userLanguage;
    if (lang.startsWith('ar')) return 'Arabic';
    return 'English';
  };

  const [selectedLanguage, setSelectedLanguage] = useState(getDeviceLanguage());
  const [screen, setScreen] = useState<Screen>('login');
  const [user, setUser] = useState<UserData | null>(null);
  const [interest, setInterest] = useState<string>('');
  const [roomData, setRoomData] = useState<{ roomId: string; topic: string; partner?: string; partnerData?: UserData } | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [inputText, setInputText] = useState('');
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [rating, setRating] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const [isEditingProfile, setIsEditingProfile] = useState(false);
  const [showLanguageModal, setShowLanguageModal] = useState(false);
  const [showCreateRoomModal, setShowCreateRoomModal] = useState(false);
  const [newRoomName, setNewRoomName] = useState('');
  const [newRoomDesc, setNewRoomDesc] = useState('');
  const [newRoomType, setNewRoomType] = useState<'permanent' | 'temporary'>('temporary');
  const [isAiLoading, setIsAiLoading] = useState(false);
  const [chatRooms, setChatRooms] = useState<ChatRoom[]>([]);
  const [isNearbyMode, setIsNearbyMode] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [editBio, setEditBio] = useState('');
  const [editSkills, setEditSkills] = useState<string[]>([]);
  const [editInterests, setEditInterests] = useState<string[]>([]);
  const [editNativeLang, setEditNativeLang] = useState(getDeviceLanguage());
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [communityUsers, setCommunityUsers] = useState<UserData[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<Set<string>>(new Set());
  const [loginError, setLoginError] = useState<string | null>(null);
  const [isLoginLoading, setIsLoginLoading] = useState(false);

  const isRTL = (user?.nativeLang || selectedLanguage) === 'Arabic';
  const t = UI_STRINGS[user?.nativeLang || selectedLanguage] || UI_STRINGS.English;

  const languages = [
    { name: 'English', code: 'en', flag: '🇺🇸' },
    { name: 'Arabic', code: 'ar', flag: '🇸🇦' },
    { name: 'Spanish', code: 'es', flag: '🇪🇸' },
    { name: 'French', code: 'fr', flag: '🇫🇷' },
    { name: 'German', code: 'de', flag: '🇩🇪' },
    { name: 'Japanese', code: 'ja', flag: '🇯🇵' },
  ];

  const categories = isRTL 
    ? ['الكل', 'البرمجة', 'الإلكترونيات', 'الفنون', 'الموسيقى', 'الطبخ', 'الأعمال', 'اللغات', 'الألعاب', 'الشركات الناشئة']
    : ['All', 'Programming', 'Electronics', 'Arts', 'Music', 'Cooking', 'Business', 'Languages', 'Gaming', 'Startups'];
  
  const trendingTopics = isRTL
    ? ['الإلكترونيات', 'الألعاب', 'البرمجة', 'الشركات الناشئة', 'الرسم الزيتي', 'الجيتار', 'الإسبانية', 'React.js']
    : ['Electronics', 'Gaming', 'Programming', 'Startups', 'Oil Painting', 'Guitar', 'Spanish', 'React.js'];
  
  const scrollRef = useRef<HTMLDivElement>(null);

  // --- Firebase Auth Listener ---
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (firebaseUser) {
        // Fetch or create user profile in Firestore
        const userRef = doc(db, 'users', firebaseUser.uid);
        try {
          const userSnap = await getDoc(userRef);
          if (userSnap.exists()) {
            const data = userSnap.data() as UserData;
            const updatedUser = { ...data, status: 'online' as const };
            setUser(updatedUser);
            setEditBio(data.bio || '');
            setEditSkills(data.skills || []);
            setEditInterests(data.interests || []);
            setEditNativeLang(data.nativeLang || getDeviceLanguage());
            
            // Update online status in Firestore
            await setDoc(userRef, { status: 'online' }, { merge: true });
          } else {
            // Create new profile
            const newUser: UserData = {
              uid: firebaseUser.uid,
              name: firebaseUser.displayName || 'User',
              email: firebaseUser.email || '',
              isGuest: false,
              skills: [],
              interests: [],
              bio: '',
              avatar: firebaseUser.photoURL || `https://picsum.photos/seed/${firebaseUser.uid}/200`,
              nativeLang: getDeviceLanguage(),
              status: 'online'
            };
            await setDoc(userRef, {
              ...newUser,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
            setUser(newUser);
          }
          // Notify socket server about the user
          socket.emit('join_server', { uid: firebaseUser.uid, name: firebaseUser.displayName || 'User' });
          setScreen('community');
        } catch (error) {
          handleFirestoreError(error, OperationType.GET, 'users');
        }
      } else {
        const guestDataStr = localStorage.getItem('mindlink_guest_user');
        if (guestDataStr) {
          try {
            const guestData = JSON.parse(guestDataStr);
            setUser(guestData);
            setScreen('community');
            socket.emit('join_server', { uid: guestData.uid, name: guestData.name });
          } catch (e) {
            setUser(null);
            setScreen('login');
          }
        } else {
          setUser(null);
          setScreen('login');
        }
      }
      setIsAuthReady(true);
    });

    // Socket listeners
    socket.on('direct_chat_invite', (data: { roomId: string; partner: string; partnerUid: string }) => {
      setRoomData({
        roomId: data.roomId,
        topic: 'Direct Chat',
        partner: data.partner,
        partnerData: {
          uid: data.partnerUid,
          name: data.partner,
          isGuest: false,
          skills: [],
          interests: [],
          bio: '',
          avatar: `https://picsum.photos/seed/${data.partnerUid}/200`,
          nativeLang: 'English',
          status: 'online'
        }
      });
      setMessages([]);
      setScreen('chat');
    });

    socket.on('match_found', async (data: { roomId: string; topic: string; partner: string; partnerData: UserData }) => {
      // Ensure room exists in Firestore so security rules work
      if (auth.currentUser) {
        const roomRef = doc(db, 'rooms', data.roomId);
        try {
          await setDoc(roomRef, {
            id: data.roomId,
            members: [auth.currentUser.uid, data.partnerData.uid],
            type: 'temporary',
            topic: data.topic,
            createdAt: serverTimestamp()
          }, { merge: true });
        } catch (e) {
          console.error("Error creating room in Firestore:", e);
        }
      }

      setRoomData({
        roomId: data.roomId,
        topic: data.topic,
        partner: data.partner,
        partnerData: data.partnerData
      });
      setScreen('chat');
    });

    socket.on('new_message', (msg: Message) => {
      // Avoid duplicate messages if they are already coming from Firestore
      setMessages(prev => {
        if (prev.find(m => m.id === msg.id)) return prev;
        return [...prev, msg];
      });
    });

    socket.on('user_status_change', (data: { uid: string; status: 'online' | 'offline' }) => {
      setOnlineUsers(prev => {
        const next = new Set(prev);
        if (data.status === 'online') next.add(data.uid);
        else next.delete(data.uid);
        return next;
      });
    });

    return () => {
      unsubscribe();
      socket.off('match_found');
      socket.off('new_message');
      socket.off('user_status_change');
    };
  }, []);

  // --- Presence Logic ---
  useEffect(() => {
    if (!user || user.isGuest) return;

    const updateStatus = async (status: 'online' | 'offline') => {
      if (!user?.uid) return;
      const userRef = doc(db, 'users', user.uid);
      try {
        await setDoc(userRef, { 
          status, 
          lastSeen: serverTimestamp() 
        }, { merge: true });
        socket.emit('update_status', { uid: user.uid, status });
      } catch (error) {
        console.error('Error updating status:', error);
      }
    };

    updateStatus('online');

    const handleVisibilityChange = () => {
      updateStatus(document.visibilityState === 'visible' ? 'online' : 'offline');
    };

    const handleBeforeUnload = () => {
      updateStatus('offline');
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      updateStatus('offline');
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [user?.uid]);

  // --- Real-time Community Users ---
  useEffect(() => {
    if (!isAuthReady || !user) return;

    const q = query(collection(db, 'users'), limit(50));
    const unsubscribe = onSnapshot(q, (snapshot) => {
      const users: UserData[] = [];
      snapshot.forEach((doc) => {
        if (doc.id !== user.uid) {
          users.push(doc.data() as UserData);
        }
      });
      setCommunityUsers(users);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, 'users');
    });

    return () => unsubscribe();
  }, [isAuthReady, user]);

  // --- Real-time Messages ---
  useEffect(() => {
    if (!roomData?.roomId || !isAuthReady) return;

    const q = query(
      collection(db, 'rooms', roomData.roomId, 'messages'),
      orderBy('timestamp', 'asc'),
      limit(100)
    );

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const newMessages: Message[] = [];
      snapshot.forEach((doc) => {
        const data = doc.data();
        newMessages.push({
          id: doc.id,
          senderId: data.senderId,
          senderName: data.senderName,
          text: data.text,
          timestamp: data.timestamp?.toDate().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) || '...'
        });
      });
      setMessages(newMessages);
    }, (error) => {
      handleFirestoreError(error, OperationType.LIST, `rooms/${roomData.roomId}/messages`);
    });

    return () => unsubscribe();
  }, [roomData?.roomId, isAuthReady]);

  useEffect(() => {
    if (chatRooms.length === 0) {
      const initialRooms: ChatRoom[] = [
        { id: 'r1', name: isRTL ? 'نادي البرمجة' : 'Code Masters', description: isRTL ? 'تعلم تطوير الويب والجوال' : 'Learn web and mobile development', members: 124, icon: '💻', category: 'Programming', isPermanent: true },
        { id: 'r2', name: isRTL ? 'عشاق الفن' : 'Art Enthusiasts', description: isRTL ? 'شارك رسوماتك ولوحاتك' : 'Share your sketches and paintings', members: 85, icon: '🎨', category: 'Arts', isPermanent: true },
        { id: 'r3', name: isRTL ? 'تبادل اللغات' : 'Language Exchange', description: isRTL ? 'مارس لغات جديدة مع الآخرين' : 'Practice new languages with others', members: 210, icon: '🌐', category: 'Languages', isPermanent: true },
        { id: 'r4', name: isRTL ? 'عالم الطبخ' : 'Cooking World', description: isRTL ? 'وصفات من جميع أنحاء العالم' : 'Recipes from all over the world', members: 56, icon: '🍳', category: 'Cooking', isPermanent: true },
        { id: 'r5', name: isRTL ? 'ريادة الأعمال' : 'Startup Hub', description: isRTL ? 'ناقش أفكار الشركات الناشئة' : 'Discuss startup ideas and business', members: 92, icon: '🚀', category: 'Business', isPermanent: true },
      ];
      setChatRooms(initialRooms);
    }
  }, [isRTL]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // --- Handlers ---
  const handleToggleNearby = () => {
    if (!isNearbyMode) {
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(
          (position) => {
            setUserLocation({
              lat: position.coords.latitude,
              lng: position.coords.longitude
            });
            setIsNearbyMode(true);
          },
          (error) => {
            console.error("Error getting location:", error);
            alert("Please enable location permissions to find people nearby.");
          }
        );
      }
    } else {
      setIsNearbyMode(false);
    }
  };

  const calculateDistance = (lat1: number, lon1: number, lat2: number, lon2: number) => {
    const R = 6371; // km
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLon = (lon2 - lon1) * Math.PI / 180;
    const a = 
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * 
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  const handleLogin = async (isGuest: boolean) => {
    setLoginError(null);
    if (isGuest) {
      const deviceLang = getDeviceLanguage();
      const userData: UserData = {
        uid: 'guest_' + Math.random().toString(36).substr(2, 9),
        name: deviceLang === 'Arabic' ? 'ضيف' : 'Guest',
        isGuest: true,
        skills: ['English'],
        interests: ['Photography'],
        bio: 'Guest user exploring the community.',
        avatar: `https://picsum.photos/seed/${Math.random()}/200`,
        nativeLang: deviceLang,
        status: 'online'
      };
      localStorage.setItem('mindlink_guest_user', JSON.stringify(userData));
      setUser(userData);
      setScreen('community');
      socket.emit('join_server', { uid: userData.uid, name: userData.name });
      return;
    }

    setIsLoginLoading(true);
    const provider = new GoogleAuthProvider();
    try {
      const result = await signInWithPopup(auth, provider);
      if (result.user) {
        // Status will be updated by onAuthStateChanged
        console.log("Google login successful");
      }
    } catch (error: any) {
      console.error('Login error:', error);
      if (error.code === 'auth/popup-blocked') {
        setLoginError(isRTL ? "يرجى السماح بالنوافذ المنبثقة لهذا الموقع لتسجيل الدخول باستخدام جوجل." : "Please allow popups for this site to sign in with Google.");
      } else if (error.code === 'auth/unauthorized-domain') {
        setLoginError(isRTL 
          ? `هذا النطاق (${window.location.hostname}) غير مصرح به في إعدادات Firebase. يرجى إضافته إلى "Authorized Domains" في وحدة تحكم Firebase.`
          : `This domain (${window.location.hostname}) is not authorized in Firebase settings. Please add it to "Authorized Domains" in the Firebase Console.`);
      } else {
        setLoginError(isRTL 
          ? `فشل تسجيل الدخول: ${error.message}. تأكد من السماح بملفات تعريف الارتباط للجهات الخارجية (Third-party cookies).` 
          : `Login failed: ${error.message}. Make sure third-party cookies are enabled.`);
      }
    } finally {
      setIsLoginLoading(false);
    }
  };

  const handleLogout = async () => {
    try {
      if (user && !user.isGuest) {
        const userRef = doc(db, 'users', user.uid);
        await setDoc(userRef, { status: 'offline' }, { merge: true });
      }
      localStorage.removeItem('mindlink_guest_user');
      await signOut(auth);
      setUser(null);
      setScreen('login');
    } catch (error) {
      console.error('Logout error:', error);
    }
  };

  const handleFindPeople = (topic: string) => {
    const safeTopic = topic || '';
    setInterest(safeTopic);
    setScreen('matching');
    
    // Use real socket matching
    socket.emit('find_match', safeTopic);
  };

  const handleSendMessage = async () => {
    if (!(inputText || '').trim() || !roomData || !user) return;
    
    const text = inputText;
    const roomId = roomData.roomId;
    
    // Send via socket for real-time
    socket.emit('send_message', { roomId, message: text });
    
    // Also save to Firestore for history
    try {
      await addDoc(collection(db, 'rooms', roomId, 'messages'), {
        senderId: user.uid,
        senderName: user.name,
        text: text,
        timestamp: serverTimestamp(),
        roomId: roomId
      });
      
      setInputText('');
      setShowEmojiPicker(false);

      // AI Bot logic
      if (text.toLowerCase().startsWith('@ai') || text.toLowerCase().includes('help') || text.toLowerCase().includes('ai?')) {
        setIsAiLoading(true);
        try {
          const prompt = text.toLowerCase().startsWith('@ai') ? text.slice(4) : text;
          const response = await ai.models.generateContent({
            model: "gemini-3-flash-preview",
            contents: `You are an AI assistant in a skill-sharing chat room about "${roomData.topic}". 
            The user asked: "${prompt}". 
            Provide a helpful, concise response in ${user?.nativeLang || 'English'}.`,
          });
          
          if (response.text) {
            await addDoc(collection(db, 'rooms', roomId, 'messages'), {
              senderId: 'ai-bot',
              senderName: t.aiAssistant,
              text: response.text,
              timestamp: serverTimestamp(),
              roomId: roomId
            });
          }
        } catch (error) {
          console.error('AI Bot error:', error);
        } finally {
          setIsAiLoading(false);
        }
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `rooms/${roomId}/messages`);
    }
  };

  const handleSaveProfile = async () => {
    if (!user || user.isGuest) return;
    
    const userRef = doc(db, 'users', user.uid);
    try {
      const updatedData = {
        ...user,
        bio: editBio || '',
        skills: editSkills || [],
        interests: editInterests || [],
        nativeLang: editNativeLang || 'English',
        updatedAt: serverTimestamp()
      };
      await setDoc(userRef, updatedData, { merge: true });
      setUser(updatedData);
      setIsEditingProfile(false);
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'users');
    }
  };

  const handleTranslate = async (messageId: string, text: string) => {
    if (translations[messageId]) return;
    setTranslatingId(messageId);
    try {
      const response = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `Translate the following text to ${user?.nativeLang || 'English'}: "${text}". Only return the translated text.`,
      });
      if (response.text) {
        setTranslations(prev => ({ ...prev, [messageId]: response.text }));
      }
    } catch (error) {
      console.error('Translation error:', error);
    } finally {
      setTranslatingId(null);
    }
  };

  const handleLeaveRoom = () => {
    setScreen('exit');
  };

  // --- Renderers ---

  const renderLogin = () => (
    <motion.div 
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className="min-h-screen speaky-gradient flex flex-col items-center justify-center p-8 text-center text-white"
    >
      <div className="absolute top-6 right-6 flex gap-2">
        {languages.slice(0, 2).map(lang => (
          <button 
            key={lang.code}
            onClick={() => {
              const langName = lang.name;
              setSelectedLanguage(langName);
              setEditNativeLang(langName);
              if (user) {
                setUser({ ...user, nativeLang: langName });
              }
            }}
            className={cn(
              "px-3 py-1.5 rounded-xl text-xs font-bold transition-all border-2",
              (user?.nativeLang || selectedLanguage) === lang.name 
                ? "bg-white text-blue-500 border-white shadow-lg" 
                : "bg-white/10 text-white border-white/20 hover:bg-white/20"
            )}
          >
            {lang.flag} {lang.name}
          </button>
        ))}
      </div>

      <motion.div 
        initial={{ scale: 0.8, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ delay: 0.2 }}
        className="mb-12 flex flex-col items-center"
      >
        <div className="w-20 h-20 bg-white rounded-3xl flex items-center justify-center mb-6 shadow-2xl rotate-12">
          <Globe className="w-12 h-12 text-blue-500 fill-blue-500" />
        </div>
        <h1 className="text-5xl font-bold mb-4 tracking-tight">{t.heroTitle}</h1>
        <p className="text-white/80 text-lg max-w-xs">{t.heroSubtitle}</p>
      </motion.div>
      
      <div className="w-full max-w-sm space-y-4">
        {loginError && (
          <motion.div 
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="bg-red-500/20 border border-red-500/50 text-red-200 p-4 rounded-2xl text-sm mb-4 flex items-start gap-3"
          >
            <AlertCircle className="w-5 h-5 shrink-0" />
            <span>{loginError}</span>
          </motion.div>
        )}
        
        <Button 
          variant="white" 
          className="w-full py-4 text-lg rounded-2xl shadow-xl" 
          onClick={() => handleLogin(false)}
          disabled={isLoginLoading}
        >
          {isLoginLoading ? (
            <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
          ) : (
            <>
              <img src="https://www.gstatic.com/firebasejs/ui/2.0.0/images/auth/google.svg" className="w-5 h-5 mr-2" alt="Google" />
              {t.getStartedGoogle}
            </>
          )}
        </Button>
        <Button variant="white" className="w-full py-4 text-lg rounded-2xl shadow-xl" onClick={() => handleLogin(false)} disabled={isLoginLoading}>
          {t.signUpEmail}
        </Button>
        <button 
          onClick={() => handleLogin(true)}
          disabled={isLoginLoading}
          className="text-white/80 hover:text-white text-sm font-medium mt-4 underline underline-offset-4 disabled:opacity-50"
        >
          {t.exploreAsGuest}
        </button>
      </div>
    </motion.div>
  );

  const renderInterestInput = () => (
    <motion.div 
      initial={{ opacity: 0, x: 20 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -20 }}
      className="min-h-screen bg-white p-8 flex flex-col"
    >
      <header className="flex items-center mb-12">
        <button onClick={() => setScreen('community')} className="p-2 -ml-2 text-slate-400">
          <ArrowLeft className="w-6 h-6" />
        </button>
      </header>

      <div className="flex-1 max-w-md mx-auto w-full">
        <h2 className="text-3xl font-bold text-slate-900 mb-2 leading-tight">{t.whatToTalkAbout}</h2>
        <p className="text-slate-500 mb-8">{t.tellUsInterest}</p>

        <div className="relative mb-10">
          <Hash className={cn("absolute top-1/2 -translate-y-1/2 w-5 h-5 text-blue-500", isRTL ? "right-4" : "left-4")} />
          <input 
            type="text" 
            placeholder="e.g. Programming, Electronics..."
            value={interest}
            onChange={(e) => setInterest(e.target.value)}
            className={cn(
              "w-full bg-slate-50 border-2 border-slate-100 rounded-2xl py-4 text-lg font-medium focus:ring-4 focus:ring-blue-500/10 focus:border-blue-500 transition-all outline-none",
              isRTL ? "pr-12 pl-4" : "pl-12 pr-4"
            )}
          />
        </div>

        <div className="mb-12">
          <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mb-4">{t.trendingTopics}</p>
          <div className="flex flex-wrap gap-3">
            {trendingTopics.map((topic, idx) => (
              <button 
                key={`${topic}-${idx}`}
                onClick={() => setInterest(topic)}
                className={cn(
                  "px-5 py-2.5 rounded-xl text-sm font-bold transition-all border-2",
                  interest === topic 
                    ? "bg-blue-500 border-blue-500 text-white shadow-lg shadow-blue-500/20 scale-105" 
                    : "bg-white border-slate-100 text-slate-600 hover:border-blue-200 hover:text-blue-500"
                )}
              >
                {topic}
              </button>
            ))}
          </div>
        </div>

        <Button 
          variant="primary" 
          className="w-full py-4 text-lg rounded-2xl shadow-xl shadow-blue-500/20"
          disabled={!(interest || '').trim()}
          onClick={() => handleFindPeople(interest)}
        >
          {t.findPeople}
        </Button>
      </div>
    </motion.div>
  );

  const renderCommunity = () => {
    const people = communityUsers.length > 0 ? communityUsers : [
      { uid: '1', name: 'Christopher', bio: 'I am a software engineer who loves teaching English and learning about photography.', skills: ['English', 'Programming'], interests: ['Photography'], avatar: 'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?w=400&h=400&fit=crop', location: { lat: 37.7749, lng: -122.4194 } },
      { uid: '2', name: 'Amelia', bio: 'I am a professional artist. I can teach you oil painting and I want to learn German.', skills: ['Arts'], interests: ['German'], avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?w=400&h=400&fit=crop', location: { lat: 37.7849, lng: -122.4294 } },
      { uid: '3', name: 'Harry', bio: 'Electronics hobbyist. I build drones and want to learn how to code them.', skills: ['Electronics'], interests: ['Programming'], avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400&h=400&fit=crop', location: { lat: 37.7649, lng: -122.4094 } },
      { uid: '4', name: 'Jamie', bio: 'Chef with 10 years of experience. I can teach you Italian cuisine.', skills: ['Cooking'], interests: ['Business'], avatar: 'https://images.unsplash.com/photo-1438761681033-6461ffad8d80?w=400&h=400&fit=crop', location: { lat: 37.7549, lng: -122.4394 } },
      { uid: '5', name: 'Elena', bio: 'Spanish teacher looking for language exchange.', skills: ['Languages'], interests: ['English'], avatar: 'https://images.unsplash.com/photo-1544005313-94ddf0286df2?w=400&h=400&fit=crop', location: { lat: 37.7949, lng: -122.4494 } },
      { uid: '6', name: 'Lucas', bio: 'Guitarist. I can teach you music theory and I want to learn Japanese.', skills: ['Music'], interests: ['Languages'], avatar: 'https://images.unsplash.com/photo-1506794778202-cad84cf45f1d?w=400&h=400&fit=crop', location: { lat: 37.7449, lng: -122.4594 } },
      { uid: '7', name: 'Sofia', bio: 'Startup founder. I can share my experience in business and I want to learn React.', skills: ['Business', 'Startups'], interests: ['Programming'], avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=400&h=400&fit=crop', location: { lat: 37.8049, lng: -122.4694 } },
      { uid: '8', name: 'Marco', bio: 'Gamer and streamer. I can teach you gaming strategies.', skills: ['Gaming'], interests: ['Arts'], avatar: 'https://images.unsplash.com/photo-1539571696357-5a69c17a67c6?w=400&h=400&fit=crop', location: { lat: 37.7349, lng: -122.4794 } },
      { uid: '9', name: 'أحمد', bio: 'أنا مبرمج تطبيقات أندرويد وأحب تعليم البرمجة باللغة العربية.', skills: ['Programming', 'البرمجة'], interests: ['English'], avatar: 'https://images.unsplash.com/photo-1552058544-f2b08422138a?w=400&h=400&fit=crop', location: { lat: 37.8149, lng: -122.4894 } },
      { uid: '10', name: 'فاطمة', bio: 'مصممة جرافيك مهتمة بتعلم اللغة الإسبانية ومشاركة خبرتي في التصميم.', skills: ['Arts', 'الفنون'], interests: ['Spanish'], avatar: 'https://images.unsplash.com/photo-1567532939604-b6b5b0db2604?w=400&h=400&fit=crop', location: { lat: 37.7249, lng: -122.4994 } }
    ];

    const filteredPeople = people.filter(p => {
      const matchesSearch = (p.name || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
                           (p.bio || '').toLowerCase().includes(searchQuery.toLowerCase());
      const matchesCategory = selectedCategory === 'All' || selectedCategory === 'الكل' || (p.skills || []).includes(selectedCategory) || (p.interests || []).includes(selectedCategory);
      
      if (isNearbyMode && userLocation && p.location) {
        const dist = calculateDistance(userLocation.lat, userLocation.lng, p.location.lat, p.location.lng);
        return matchesSearch && matchesCategory && dist < 50; // Show within 50km
      }
      
      return matchesSearch && matchesCategory;
    });

    return (
      <div className="min-h-screen bg-white pb-20">
        <header className="px-6 py-4 border-b border-slate-100 sticky top-0 bg-white/80 backdrop-blur-md z-10">
          <div className="flex justify-between items-center mb-4">
            <h2 className="text-2xl font-bold text-slate-900">{t.explore}</h2>
            <div className="flex items-center gap-2">
              <button 
                onClick={handleToggleNearby}
                className={cn(
                  "p-2 rounded-xl flex items-center gap-1 text-sm font-bold transition-all",
                  isNearbyMode ? "bg-blue-500 text-white" : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                )}
              >
                <MapPin className="w-4 h-4" />
                {t.nearby}
              </button>
              <button 
                onClick={() => setShowFilters(true)}
                className="p-2 text-blue-500 font-semibold text-sm flex items-center gap-1"
              >
                <Filter className="w-4 h-4" />
                {t.filters}
              </button>
            </div>
          </div>
          <div className="relative mb-4">
            <Search className={cn("absolute top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400", isRTL ? "right-3" : "left-3")} />
            <input 
              type="text" 
              placeholder={t.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className={cn(
                "w-full bg-slate-100 border-none rounded-xl py-2 text-sm focus:ring-2 focus:ring-blue-500/20",
                isRTL ? "pr-10 pl-4" : "pl-10 pr-4"
              )}
            />
          </div>
          <div className="flex gap-2 overflow-x-auto pb-2 no-scrollbar">
            {categories.map(cat => (
              <button 
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={cn(
                  "px-4 py-1.5 rounded-full text-xs font-bold whitespace-nowrap transition-all",
                  selectedCategory === cat ? "bg-blue-500 text-white shadow-md" : "bg-slate-100 text-slate-500 hover:bg-slate-200"
                )}
              >
                {cat}
              </button>
            ))}
          </div>
        </header>

        <div className="p-4 space-y-4">
          {filteredPeople.map((person, i) => {
            const dist = userLocation && person.location ? calculateDistance(userLocation.lat, userLocation.lng, person.location.lat, person.location.lng) : null;
            
            return (
              <motion.div 
                key={person.uid || `person-${i}`}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.05 }}
                onClick={() => {
                  if (!user) return;
                  const roomId = `direct_${[user.uid, person.uid].sort().join('_')}`;
                  socket.emit('join_direct_chat', { targetUid: person.uid, roomId });
                  setRoomData({
                    roomId,
                    topic: 'Direct Chat',
                    partner: person.name,
                    partnerData: person
                  });
                  setMessages([]);
                  setScreen('chat');
                }}
                className="bg-white rounded-3xl p-4 shadow-sm border border-slate-100 flex gap-4 cursor-pointer hover:shadow-md transition-shadow"
              >
                <div className="relative">
                  <img src={person.avatar} className="w-20 h-20 rounded-2xl object-cover" alt={person.name} referrerPolicy="no-referrer" />
                  <div className={cn(
                    "absolute -bottom-1 -right-1 w-4 h-4 border-2 border-white rounded-full",
                    (onlineUsers.has(person.uid) || person.status === 'online') ? "bg-green-500" : "bg-slate-300"
                  )} />
                </div>
                <div className="flex-1">
                  <div className="flex justify-between items-start mb-1">
                    <div>
                      <h4 className="font-bold text-slate-900">{person.name}</h4>
                      {dist !== null && (
                        <div className="flex items-center gap-1 text-[10px] text-blue-500 font-bold">
                          <MapPin className="w-3 h-3" />
                          <span>{dist.toFixed(1)} {t.km}</span>
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-1 text-[10px] text-slate-400">
                      <span>4.9</span>
                      <Star className="w-3 h-3 text-yellow-400 fill-yellow-400" />
                    </div>
                  </div>
                  <p className="text-xs text-slate-500 line-clamp-2 mb-3 leading-relaxed">
                    {translations[person.uid] || person.bio}
                  </p>
                  <div className="flex justify-between items-end">
                    <div className="flex flex-wrap gap-2">
                      {(person.skills || []).map((skill, idx) => (
                        <span key={`${person.uid}-skill-${idx}`} className="px-2 py-0.5 bg-blue-50 text-blue-600 text-[10px] font-bold rounded-md">
                          {skill}
                        </span>
                      ))}
                    </div>
                    <button 
                      onClick={(e) => {
                        e.stopPropagation();
                        handleTranslate(person.uid, person.bio);
                      }}
                      className="p-2 text-slate-300 hover:text-blue-500 transition-colors"
                    >
                      <Languages className={cn("w-4 h-4", translatingId === person.uid && "animate-pulse")} />
                    </button>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </div>

        <div className="fixed bottom-24 right-6 z-30">
          <motion.button 
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setScreen('interest_input')}
            className={cn(
              "bg-blue-500 text-white p-4 rounded-2xl shadow-2xl flex items-center gap-2 font-bold",
              isRTL ? "flex-row-reverse" : "flex-row"
            )}
          >
            <Plus className="w-6 h-6" />
            <span>{t.findPartner}</span>
          </motion.button>
        </div>

        <AnimatePresence>
          {showFilters && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4"
              onClick={() => setShowFilters(false)}
            >
              <motion.div 
                initial={{ y: 100 }}
                animate={{ y: 0 }}
                exit={{ y: 100 }}
                className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl p-6 space-y-6"
                onClick={e => e.stopPropagation()}
              >
                <div className="flex justify-between items-center">
                  <h3 className="text-xl font-bold text-slate-900">Filters</h3>
                  <button onClick={() => setShowFilters(false)} className="text-slate-400">
                    <ArrowLeft className="w-6 h-6 rotate-90" />
                  </button>
                </div>

                <div className="space-y-4">
                  <div>
                    <p className="text-xs font-bold text-slate-400 uppercase mb-2">Category</p>
                    <div className="flex flex-wrap gap-2">
                      {categories.map(cat => (
                        <button 
                          key={cat}
                          onClick={() => setSelectedCategory(cat)}
                          className={cn(
                            "px-4 py-2 rounded-xl text-sm font-medium transition-colors",
                            selectedCategory === cat ? "bg-blue-500 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                          )}
                        >
                          {cat}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <Button className="w-full" onClick={() => setShowFilters(false)}>Apply Filters</Button>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        <BottomNav active="community" setScreen={setScreen} isRTL={isRTL} t={t} />
      </div>
    );
  };

  const renderRooms = () => {
    return (
      <div className="min-h-screen bg-slate-50 pb-20">
        <header className="px-6 py-4 border-b border-slate-100 sticky top-0 bg-white/80 backdrop-blur-md z-10 flex justify-between items-center">
          <div>
            <h2 className="text-2xl font-bold text-slate-900">{t.rooms}</h2>
            <p className="text-xs text-slate-400 font-bold uppercase mt-1">{t.activeRooms}</p>
          </div>
          <button 
            onClick={() => setShowCreateRoomModal(true)}
            className="p-2 bg-blue-500 text-white rounded-xl shadow-lg hover:bg-blue-600 transition-all"
          >
            <Plus className="w-5 h-5" />
          </button>
        </header>

        <div className="p-4 grid grid-cols-1 gap-4">
          {chatRooms.map((room, i) => (
            <motion.div 
              key={room.id || `room-${i}`}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: i * 0.05 }}
              onClick={() => {
                setRoomData({ roomId: room.id, topic: room.name, partner: room.name });
                setScreen('chat');
                setMessages([{
                  id: 'welcome',
                  senderId: 'system',
                  senderName: 'System',
                  text: isRTL ? `مرحباً بك في ${room.name}! اكتب ai? للحصول على مساعدة.` : `Welcome to ${room.name}! Type ai? to get help.`,
                  timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                }]);
              }}
              className="bg-white rounded-3xl p-5 shadow-sm border border-slate-100 flex items-center gap-4 cursor-pointer hover:shadow-md transition-all group"
            >
              <div className="w-16 h-16 bg-blue-50 rounded-2xl flex items-center justify-center text-3xl group-hover:scale-110 transition-transform">
                {room.icon}
              </div>
              <div className="flex-1">
                <div className="flex justify-between items-center mb-1">
                  <div className="flex items-center gap-2">
                    <h4 className="font-bold text-slate-900">{room.name}</h4>
                    {room.isPermanent ? (
                      <Badge className="bg-blue-100 text-blue-700">{t.permanent}</Badge>
                    ) : (
                      <Badge className="bg-orange-100 text-orange-700">{t.temporary}</Badge>
                    )}
                  </div>
                  <div className="flex items-center gap-1 text-[10px] text-slate-400 font-bold">
                    <Users className="w-3 h-3" />
                    <span>{room.members}</span>
                  </div>
                </div>
                <p className="text-xs text-slate-500 mb-2">{room.description}</p>
                <Badge className="bg-blue-50 text-blue-600">{room.category}</Badge>
              </div>
            </motion.div>
          ))}
        </div>

        <BottomNav active="rooms" setScreen={setScreen} isRTL={isRTL} t={t} />
      </div>
    );
  };

  const renderMessages = () => (
    <div className="min-h-screen bg-white pb-20">
      <header className="px-6 py-4 border-b border-slate-100 sticky top-0 bg-white/80 backdrop-blur-md z-10">
        <h2 className="text-2xl font-bold text-slate-900">{t.messages}</h2>
      </header>

      <div className="p-2">
        {conversations.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center px-8">
            <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mb-4">
              <MessageCircle className="w-8 h-8 text-slate-300" />
            </div>
            <h3 className="text-lg font-bold text-slate-900 mb-2">{t.noMessages}</h3>
            <p className="text-slate-500 text-sm">{t.startConversation}</p>
            <Button variant="primary" className="mt-6" onClick={() => setScreen('community')}>
              {t.browseCommunity}
            </Button>
          </div>
        ) : (
          conversations.map((conv, i) => (
            <div 
              key={conv.id || `conv-${i}`}
              onClick={() => {
                setRoomData({ roomId: conv.id, topic: 'Chat', partner: conv.partner.name, partnerData: conv.partner });
                setScreen('chat');
              }}
              className="flex items-center gap-4 p-4 hover:bg-slate-50 rounded-2xl cursor-pointer transition-colors"
            >
              <div className="relative">
                <img src={conv.partner.avatar} className="w-14 h-14 rounded-full object-cover" alt={conv.partner.name} />
                <div className={cn(
                  "absolute bottom-0 right-0 w-3.5 h-3.5 border-2 border-white rounded-full",
                  conv.partner.status === 'online' ? "bg-green-500" : "bg-slate-300"
                )} />
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex justify-between items-baseline mb-1">
                  <h4 className="font-bold text-slate-900 truncate">{conv.partner.name}</h4>
                  <span className="text-[10px] text-slate-400 font-medium">{conv.timestamp}</span>
                </div>
                <div className="flex justify-between items-center">
                  <p className="text-sm text-slate-500 truncate">{conv.lastMessage}</p>
                  {conv.unreadCount > 0 && (
                    <span className="bg-blue-500 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
                      {conv.unreadCount}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>

      <BottomNav active="messages" setScreen={setScreen} isRTL={isRTL} t={t} />
    </div>
  );

  const renderProfile = () => (
    <div className="min-h-screen bg-slate-50 pb-20">
      <header className="bg-white px-6 py-4 border-b border-slate-100 sticky top-0 z-10 flex justify-between items-center">
        <h2 className="text-2xl font-bold text-slate-900">{t.profile}</h2>
        <button className="p-2 text-slate-400 hover:text-slate-600">
          <MoreVertical className="w-5 h-5" />
        </button>
      </header>

      <div className="p-6 space-y-6">
        <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 flex flex-col items-center text-center">
          <div className="relative mb-4">
            <img src={user?.avatar} className="w-24 h-24 rounded-3xl object-cover shadow-lg" alt="Profile" />
            <button className="absolute -bottom-2 -right-2 bg-blue-500 text-white p-2 rounded-xl shadow-lg hover:bg-blue-600 transition-colors">
              <Camera className="w-4 h-4" />
            </button>
          </div>
          <h3 className="text-xl font-bold text-slate-900">{user?.name}</h3>
          <p className="text-sm text-slate-500 mt-1">{user?.isGuest ? t.guestUser : t.verifiedMember}</p>
          
          <div className="flex gap-4 mt-6 w-full">
            <div className="flex-1 bg-slate-50 rounded-2xl p-3">
              <p className="text-[10px] text-slate-400 font-bold uppercase mb-1">{t.skills}</p>
              <div className="flex flex-wrap items-center justify-center gap-1">
                {(user?.skills || []).map((s, idx) => (
                  <span key={`my-skill-${idx}`} className="text-[10px] font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md">{s}</span>
                ))}
              </div>
            </div>
            <div className="flex-1 bg-slate-50 rounded-2xl p-3">
              <p className="text-[10px] text-slate-400 font-bold uppercase mb-1">{t.interests}</p>
              <div className="flex flex-wrap items-center justify-center gap-1">
                {(user?.interests || []).map((s, idx) => (
                  <span key={`my-interest-${idx}`} className="text-[10px] font-bold text-slate-600 bg-slate-200 px-2 py-0.5 rounded-md">{s}</span>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-100 space-y-4">
          <h4 className="font-bold text-slate-900 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <User className="w-4 h-4 text-blue-500" />
              {t.aboutMe}
            </div>
            {!isEditingProfile && (
              <button onClick={() => setIsEditingProfile(true)} className="text-xs text-blue-500 font-bold">{t.edit}</button>
            )}
          </h4>
          {isEditingProfile ? (
            <div className="space-y-4">
              <div>
                <p className="text-[10px] text-slate-400 font-bold uppercase mb-2">{t.bio}</p>
                <textarea 
                  value={editBio}
                  onChange={(e) => setEditBio(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-2xl p-4 text-sm focus:ring-2 focus:ring-blue-500/20 min-h-[100px]"
                />
              </div>
              <div>
                <p className="text-[10px] text-slate-400 font-bold uppercase mb-2">{t.skillsComma}</p>
                <input 
                  type="text"
                  value={editSkills.join(', ')}
                  onChange={(e) => setEditSkills(e.target.value.split(',').map(s => s.trim()))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-sm focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div>
                <p className="text-[10px] text-slate-400 font-bold uppercase mb-2">{t.interestsComma}</p>
                <input 
                  type="text"
                  value={editInterests.join(', ')}
                  onChange={(e) => setEditInterests(e.target.value.split(',').map(s => s.trim()))}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-sm focus:ring-2 focus:ring-blue-500/20"
                />
              </div>
              <div>
                <p className="text-[10px] text-slate-400 font-bold uppercase mb-2">{t.nativeLanguage}</p>
                <select 
                  value={editNativeLang}
                  onChange={(e) => setEditNativeLang(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-sm focus:ring-2 focus:ring-blue-500/20 outline-none"
                >
                  {languages.map(lang => (
                    <option key={lang.code} value={lang.name}>{lang.flag} {lang.name}</option>
                  ))}
                </select>
              </div>
              <div className="flex gap-2">
                <Button 
                  variant="primary" 
                  className="flex-1 py-2 text-sm rounded-xl"
                  onClick={handleSaveProfile}
                >
                  {t.save}
                </Button>
                <Button 
                  variant="outline" 
                  className="flex-1 py-2 text-sm rounded-xl"
                  onClick={() => {
                    setEditBio(user?.bio || '');
                    setEditSkills(user?.skills || []);
                    setEditInterests(user?.interests || []);
                    setIsEditingProfile(false);
                  }}
                >
                  {t.cancel}
                </Button>
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-600 leading-relaxed">
              {user?.bio}
            </p>
          )}
        </div>

        <div className="bg-white rounded-3xl p-4 shadow-sm border border-slate-100 space-y-1">
          <button 
            onClick={() => setShowLanguageModal(true)}
            className="w-full flex items-center justify-between p-3 hover:bg-slate-50 rounded-xl transition-colors text-slate-700"
          >
            <div className="flex items-center gap-3">
              <Languages className="w-5 h-5 text-slate-400" />
              <span className="text-sm font-medium">{t.languageSettings}</span>
            </div>
            <Plus className="w-4 h-4 text-slate-300" />
          </button>
          <button className="w-full flex items-center justify-between p-3 hover:bg-slate-50 rounded-xl transition-colors text-slate-700">
            <div className="flex items-center gap-3">
              <Star className="w-5 h-5 text-slate-400" />
              <span className="text-sm font-medium">{t.myReviews}</span>
            </div>
            <Plus className="w-4 h-4 text-slate-300" />
          </button>
          <button 
            onClick={() => setScreen('login')}
            className="w-full flex items-center justify-between p-3 hover:bg-red-50 rounded-xl transition-colors text-red-500"
          >
            <div className="flex items-center gap-3">
              <LogOut className="w-5 h-5" />
              <span className="text-sm font-medium">{t.logout}</span>
            </div>
          </button>
        </div>
      </div>

      <BottomNav active="profile" setScreen={setScreen} isRTL={isRTL} t={t} />
    </div>
  );

  const renderMatching = () => (
    <div className="min-h-screen bg-white flex flex-col items-center justify-center p-8 text-center">
      <div className="relative mb-12">
        <motion.div 
          animate={{ scale: [1, 1.2, 1], opacity: [0.3, 0.1, 0.3] }}
          transition={{ duration: 2, repeat: Infinity }}
          className="absolute inset-0 bg-blue-500 rounded-full blur-3xl"
        />
        <div className="w-32 h-32 border-4 border-blue-100 border-t-blue-500 rounded-full animate-spin relative z-10" />
        <Globe className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-12 h-12 text-blue-500 animate-pulse" />
      </div>
      <h2 className="text-2xl font-bold text-slate-900 mb-2">{t.findingPeople}</h2>
      <p className="text-slate-500">{t.matchingSubtitle} <span className="text-blue-500 font-bold">{interest}</span></p>
      <div className="mt-8 flex gap-2">
        {[1, 2, 3].map(i => (
          <motion.div 
            key={i}
            animate={{ y: [0, -10, 0] }}
            transition={{ duration: 1, repeat: Infinity, delay: i * 0.2 }}
            className="w-2 h-2 bg-blue-500 rounded-full"
          />
        ))}
      </div>
      <Button variant="ghost" className="mt-12" onClick={() => setScreen('community')}>{t.cancel}</Button>
    </div>
  );

  const renderChat = () => (
    <div className="min-h-screen flex flex-col bg-white">
      <header className="p-4 border-b border-slate-100 flex items-center justify-between sticky top-0 bg-white/90 backdrop-blur-md z-10">
        <div className="flex items-center gap-3">
          <button onClick={handleLeaveRoom} className="p-1 text-slate-400">
            <ArrowLeft className="w-6 h-6" />
          </button>
          <div className="flex items-center gap-3">
            <div className="relative">
              <img src={`https://picsum.photos/seed/${roomData?.partner}/100`} className="w-10 h-10 rounded-full object-cover" alt="Partner" />
              <div className={cn(
                "absolute -bottom-0.5 -right-0.5 w-3 h-3 border-2 border-white rounded-full",
                roomData?.partnerData?.status === 'online' ? "bg-green-500" : "bg-slate-300"
              )} />
            </div>
            <div>
              <h3 className="text-slate-900 font-bold text-sm">{roomData?.partner || 'Nathan'}</h3>
              <p className="text-[10px] text-slate-400">{roomData?.partnerData?.status === 'online' ? 'Online' : t.lastSeen + ' 18:12'}</p>
            </div>
          </div>
        </div>
        <button className="p-2 text-slate-400">
          <MoreVertical className="w-5 h-5" />
        </button>
      </header>

      <div 
        ref={scrollRef}
        className="flex-1 overflow-y-auto p-4 space-y-4 bg-slate-50/50"
      >
        <div className="text-center py-4">
          <span className="text-[10px] text-slate-400 font-bold uppercase bg-white px-3 py-1 rounded-full border border-slate-100">{t.today}</span>
        </div>

          {messages.map((msg, i) => {
            const isMe = msg.senderId === user?.uid;
            const isBot = msg.senderId === 'ai-bot';
            const isSystem = msg.senderId === 'system';
            const translatedText = translations[msg.id];
            return (
              <div 
                key={msg.id || `msg-${i}`} 
                className={cn(
                  "flex items-end gap-2",
                  isMe ? "flex-row-reverse" : "flex-row",
                  isSystem && "justify-center"
                )}
              >
              {isSystem ? (
                <span className="text-[10px] text-slate-400 font-bold uppercase bg-white px-3 py-1 rounded-full border border-slate-100">{msg.text}</span>
              ) : (
                <>
                  {!isMe && (
                    isBot ? (
                      <div className="w-6 h-6 bg-blue-500 rounded-full flex items-center justify-center mb-1">
                        <Bot className="w-4 h-4 text-white" />
                      </div>
                    ) : (
                      <img src={roomData?.partnerData?.avatar || `https://picsum.photos/seed/${roomData?.partner}/100`} className="w-6 h-6 rounded-full mb-1" alt="Avatar" />
                    )
                  )}
                  <div className="flex flex-col gap-1 max-w-[75%]">
                    <div className={cn(
                      "px-4 py-2 rounded-2xl text-sm shadow-sm relative group",
                      isMe 
                        ? "bg-blue-500 text-white rounded-br-none" 
                        : isBot 
                          ? "bg-slate-800 text-white rounded-bl-none"
                          : "bg-white text-slate-700 border border-slate-100 rounded-bl-none"
                    )}>
                      {msg.text}
                      {!isMe && !isBot && (
                        <button 
                          onClick={() => handleTranslate(msg.id, msg.text)}
                          disabled={translatingId === msg.id}
                          className="absolute -right-10 top-1/2 -translate-y-1/2 p-1 text-slate-300 hover:text-blue-500 opacity-0 group-hover:opacity-100 transition-opacity"
                        >
                          <Languages className={cn("w-4 h-4", translatingId === msg.id && "animate-pulse")} />
                        </button>
                      )}
                    </div>
                    {translatedText && (
                      <div className="px-3 py-1 bg-blue-50 text-blue-600 text-[10px] rounded-lg italic border border-blue-100">
                        {translatedText}
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          );
        })}
        {isAiLoading && (
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 bg-blue-500 rounded-full flex items-center justify-center">
              <Bot className="w-4 h-4 text-white animate-pulse" />
            </div>
            <span className="text-[10px] text-slate-400 font-bold animate-pulse">{t.aiThinking}</span>
          </div>
        )}
      </div>

      <div className="p-4 bg-white border-t border-slate-100">
        <div className="flex items-center gap-3">
          <button className="text-slate-400"><Camera className="w-6 h-6" /></button>
          <div className="flex-1 relative">
            <input 
              type="text"
              placeholder={t.typeMessage}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onKeyPress={(e) => e.key === 'Enter' && handleSendMessage()}
              className="w-full bg-slate-100 border-none rounded-2xl py-2 px-4 text-sm focus:ring-2 focus:ring-blue-500/20"
            />
            <button className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400">
              <Smile className="w-5 h-5" />
            </button>
          </div>
          <button 
            onClick={handleSendMessage}
            disabled={!inputText.trim()}
            className="p-2 text-blue-500 disabled:text-slate-300"
          >
            <Send className="w-6 h-6" />
          </button>
        </div>
      </div>
    </div>
  );

  const renderExit = () => (
    <div className="min-h-screen bg-white flex flex-col items-center justify-center p-8 text-center">
      <div className="w-20 h-20 bg-blue-50 rounded-full flex items-center justify-center mb-8">
        <Star className="text-blue-500 w-10 h-10 fill-blue-500" />
      </div>
      <h2 className="text-3xl font-bold text-slate-900 mb-2">{t.greatChat}</h2>
      <p className="text-slate-500 mb-12">{t.rateConversation} {roomData?.partner}</p>

      <div className="flex gap-4 mb-12">
        {[1, 2, 3, 4, 5].map((s) => (
          <button 
            key={s} 
            onClick={() => setRating(s)}
            className={cn(
              "w-12 h-12 rounded-2xl flex items-center justify-center transition-all",
              rating >= s ? "bg-blue-500 text-white" : "bg-slate-100 text-slate-400"
            )}
          >
            <Star className={cn("w-6 h-6", rating >= s && "fill-white")} />
          </button>
        ))}
      </div>

      <Button className="w-full max-w-xs" onClick={() => {
        setMessages([]);
        setRoomData(null);
        setScreen('community');
      }}>
        {t.backToCommunity}
      </Button>
    </div>
  );

  const renderLanguageModal = () => (
    <AnimatePresence>
      {showLanguageModal && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4"
          onClick={() => setShowLanguageModal(false)}
        >
          <motion.div 
            initial={{ y: 100 }}
            animate={{ y: 0 }}
            exit={{ y: 100 }}
            className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl p-6 space-y-6"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex justify-between items-center">
              <h3 className="text-xl font-bold text-slate-900">{t.languageSettings}</h3>
              <button onClick={() => setShowLanguageModal(false)} className="text-slate-400">
                <Plus className="w-6 h-6 rotate-45" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3">
              {languages.filter(l => UI_STRINGS[l.name]).map(lang => (
                <button 
                  key={lang.code}
                  onClick={async () => {
                    const langName = lang.name;
                    setSelectedLanguage(langName);
                    if (user) {
                      const newUser = { ...user, nativeLang: langName };
                      setUser(newUser);
                      if (!user.isGuest) {
                        try {
                          await setDoc(doc(db, 'users', user.uid), { nativeLang: langName }, { merge: true });
                        } catch (error) {
                          handleFirestoreError(error, OperationType.UPDATE, 'users');
                        }
                      }
                    }
                    setShowLanguageModal(false);
                  }}
                  className={cn(
                    "flex items-center justify-between p-4 rounded-2xl border-2 transition-all",
                    (user?.nativeLang || selectedLanguage) === lang.name 
                      ? "border-blue-500 bg-blue-50" 
                      : "border-slate-100 hover:border-blue-200"
                  )}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">{lang.flag}</span>
                    <span className="font-bold text-slate-700">{lang.name}</span>
                  </div>
                  {(user?.nativeLang || selectedLanguage) === lang.name && (
                    <div className="w-6 h-6 bg-blue-500 rounded-full flex items-center justify-center">
                      <Plus className="w-4 h-4 text-white rotate-45" />
                    </div>
                  )}
                </button>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  const renderCreateRoomModal = () => (
    <AnimatePresence>
      {showCreateRoomModal && (
        <motion.div 
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4"
          onClick={() => setShowCreateRoomModal(false)}
        >
          <motion.div 
            initial={{ y: 100 }}
            animate={{ y: 0 }}
            exit={{ y: 100 }}
            className="bg-white w-full max-w-md rounded-t-3xl sm:rounded-3xl p-6 space-y-6"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex justify-between items-center">
              <h3 className="text-xl font-bold text-slate-900">{t.createRoom}</h3>
              <button onClick={() => setShowCreateRoomModal(false)} className="text-slate-400">
                <Plus className="w-6 h-6 rotate-45" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <p className="text-[10px] text-slate-400 font-bold uppercase mb-2">{t.roomName}</p>
                <input 
                  type="text"
                  value={newRoomName}
                  onChange={(e) => setNewRoomName(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-sm focus:ring-2 focus:ring-blue-500/20"
                  placeholder="e.g. Python Club"
                />
              </div>
              <div>
                <p className="text-[10px] text-slate-400 font-bold uppercase mb-2">{t.roomDescription}</p>
                <textarea 
                  value={newRoomDesc}
                  onChange={(e) => setNewRoomDesc(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl p-3 text-sm focus:ring-2 focus:ring-blue-500/20 min-h-[80px]"
                  placeholder="What is this room about?"
                />
              </div>
              <div>
                <p className="text-[10px] text-slate-400 font-bold uppercase mb-2">{t.roomType}</p>
                <div className="flex gap-2">
                  <button 
                    onClick={() => setNewRoomType('temporary')}
                    className={cn(
                      "flex-1 py-2 rounded-xl text-xs font-bold border-2 transition-all",
                      newRoomType === 'temporary' ? "bg-blue-500 border-blue-500 text-white" : "bg-white border-slate-100 text-slate-500"
                    )}
                  >
                    {t.temporary}
                  </button>
                  <button 
                    onClick={() => setNewRoomType('permanent')}
                    className={cn(
                      "flex-1 py-2 rounded-xl text-xs font-bold border-2 transition-all",
                      newRoomType === 'permanent' ? "bg-blue-500 border-blue-500 text-white" : "bg-white border-slate-100 text-slate-500"
                    )}
                  >
                    {t.permanent}
                  </button>
                </div>
              </div>
            </div>

            <Button 
              className="w-full" 
              disabled={!newRoomName.trim()}
              onClick={() => {
                const newRoom: ChatRoom = {
                  id: Math.random().toString(36).substr(2, 9),
                  name: newRoomName,
                  description: newRoomDesc,
                  members: 1,
                  icon: '💬',
                  category: 'General',
                  isPermanent: newRoomType === 'permanent'
                };
                setChatRooms(prev => [newRoom, ...prev]);
                setShowCreateRoomModal(false);
                setNewRoomName('');
                setNewRoomDesc('');
              }}
            >
              {t.create}
            </Button>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  return (
    <ErrorBoundary>
      <div className={cn("bg-slate-50 min-h-screen text-slate-800 font-sans", isRTL && "font-arabic")} dir={isRTL ? 'rtl' : 'ltr'}>
        {!isAuthReady ? (
          <div className="min-h-screen flex items-center justify-center bg-slate-50">
            <div className="w-12 h-12 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
          </div>
        ) : (
          <>
            <AnimatePresence mode="wait">
              {screen === 'login' && renderLogin()}
              {screen === 'interest_input' && renderInterestInput()}
              {screen === 'community' && renderCommunity()}
              {screen === 'rooms' && renderRooms()}
              {screen === 'messages' && renderMessages()}
              {screen === 'profile' && renderProfile()}
              {screen === 'matching' && renderMatching()}
              {screen === 'chat' && renderChat()}
              {screen === 'exit' && renderExit()}
            </AnimatePresence>
            {renderLanguageModal()}
            {renderCreateRoomModal()}
          </>
        )}
      </div>
    </ErrorBoundary>
  );
}

// --- Sub-components ---

const BottomNav = ({ active, setScreen, isRTL, t }: { active: string; setScreen: (s: Screen) => void; isRTL: boolean; t: any }) => (
  <nav className="fixed bottom-0 left-0 right-0 bg-white border-t border-slate-100 px-8 py-3 flex justify-between items-center z-20">
    <button 
      onClick={() => setScreen('community')}
      className={cn("flex flex-col items-center gap-1 transition-colors", active === 'community' ? "text-blue-500" : "text-slate-300 hover:text-slate-400")}
    >
      <Search className="w-6 h-6" />
      <span className="text-[10px] font-bold">{t.explore}</span>
    </button>
    <button 
      onClick={() => setScreen('rooms')}
      className={cn("flex flex-col items-center gap-1 transition-colors", active === 'rooms' ? "text-blue-500" : "text-slate-300 hover:text-slate-400")}
    >
      <Globe className="w-6 h-6" />
      <span className="text-[10px] font-bold">{t.rooms}</span>
    </button>
    <button 
      onClick={() => setScreen('messages')}
      className={cn("flex flex-col items-center gap-1 transition-colors", active === 'messages' ? "text-blue-500" : "text-slate-300 hover:text-slate-400")}
    >
      <MessageCircle className="w-6 h-6" />
      <span className="text-[10px] font-bold">{t.messages}</span>
    </button>
    <button 
      onClick={() => setScreen('profile')}
      className={cn("flex flex-col items-center gap-1 transition-colors", active === 'profile' ? "text-blue-500" : "text-slate-300 hover:text-slate-400")}
    >
      <User className="w-6 h-6" />
      <span className="text-[10px] font-bold">{t.profile}</span>
    </button>
  </nav>
);
