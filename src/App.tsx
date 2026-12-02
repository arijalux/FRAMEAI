import React, { useState, useEffect, Suspense, lazy } from 'react';
import { OpticalFrame, CartItem, Order, OrderStatus, CustomDesignRequest, CustomDesignStatus, FaceAnalysisResult, FrameShape, FrameMaterial, FaceShape, FrameColorOption, LensConfiguration } from './types';
import { INITIAL_FRAMES } from './data/initialFrames';
import {
  fetchCatalogFrames,
  fetchAllOrders,
  fetchCustomDesigns,
  updateCustomDesignStatus,
  saveFrameToDb,
  updateOrderStatusInDb,
  checkIsAdmin,
  isSuperAdmin,
  saveUserProfile,
  refreshCurrentUser,
  resendVerification,
  auth,
  loginWithGoogle,
  logoutUser,
  onAuthStateChanged,
  User,
} from './lib/firebase';
import { calculateFaceFrameMatchScore } from './utils/opticalMath';
import { formatRupiah, faceShapeLabel, frameShapeLabel, materialLabel } from './utils/format';

// Components
import { LazyThreeFrameCanvas } from './components/LazyThreeFrameCanvas';
import { LensConfiguratorModal } from './components/LensConfiguratorModal';
import { ShoppingBagDrawer } from './components/ShoppingBagDrawer';
import { UserSavedLooksModal } from './components/UserSavedLooksModal';
import { LandingHero } from './components/LandingHero';
import { FrameDetailView } from './components/FrameDetailView';
import { AuthModal } from './components/AuthModal';
import { ProfileMenu } from './components/ProfileMenu';
import { CatalogBanners } from './components/CatalogBanners';
import { FrameAILogo } from './components/FrameAILogo';
import { REAL_SIZE_PARAM } from './components/realsize/realSizeModels';

// Secondary views are code-split so the catalog loads fast
const ARFaceTryOn = lazy(() => import('./components/ARFaceTryOn').then((m) => ({ default: m.ARFaceTryOn })));
const FrameComparisonBench = lazy(() =>
  import('./components/FrameComparisonBench').then((m) => ({ default: m.FrameComparisonBench }))
);
const AIFrameFinder = lazy(() => import('./components/AIFrameFinder').then((m) => ({ default: m.AIFrameFinder })));
const CustomFrameDesigner = lazy(() =>
  import('./components/CustomFrameDesigner').then((m) => ({ default: m.CustomFrameDesigner }))
);
const AITryOnView = lazy(() => import('./components/AITryOnView').then((m) => ({ default: m.AITryOnView })));
const RealSizeViewer = lazy(() => import('./components/RealSizeViewer').then((m) => ({ default: m.RealSizeViewer })));
const SellerOperationsPortal = lazy(() =>
  import('./components/SellerOperationsPortal').then((m) => ({ default: m.SellerOperationsPortal }))
);

// Icons
import {
  Sparkles,
  Camera,
  ShoppingBag,
  SlidersHorizontal,
  Eye,
  Sliders,
  Check,
  Heart,
  Search,
  Filter,
  User as UserIcon,
  HelpCircle,
  Layers,
  ArrowRight,
  ArrowUpRight,
  LayoutGrid,
  Store,
  Plus,
  Shield,
  Flame,
} from 'lucide-react';

const BOOKMARKS_KEY = 'frameai:bookmarks';

const FRAME_ONLY_LENS: LensConfiguration = {
  type: 'non_prescription',
  index: '1.50_standard',
  blueLightFilter: false,
  photochromic: false,
  antiReflective: false,
};

export default function App() {
  // Navigation View
  const [activeView, setActiveView] = useState<'home' | 'catalog' | 'detail' | 'ar_tryon' | 'ai_tryon' | '3d_studio' | 'compare' | 'finder' | 'custom' | 'real_size' | 'seller'>(() =>
    // The printed card's QR code opens the real-size viewer directly
    new URLSearchParams(window.location.search).has(REAL_SIZE_PARAM) ? 'real_size' : 'home'
  );

  // Catalog & Frame State
  const [frames, setFrames] = useState<OpticalFrame[]>(INITIAL_FRAMES);
  const [selectedFrame, setSelectedFrame] = useState<OpticalFrame>(INITIAL_FRAMES[0]);
  // Starts empty: comparing begins from a frame the visitor picks in Koleksi
  const [comparedFrames, setComparedFrames] = useState<OpticalFrame[]>([]);

  // Filter State
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [shapeFilter, setShapeFilter] = useState<string>('All');
  const [materialFilter, setMaterialFilter] = useState<string>('All');
  // Unknown until the visitor picks a shape, runs the AI face scan or completes Cari dengan AI;
  // match scores are hidden until then rather than assuming a face shape
  const [userFaceShape, setUserFaceShape] = useState<FaceShape | null>(null);
  // Frames the visitor bookmarked; kept in this browser only, so a failed read just starts empty
  const [bookmarkedIds, setBookmarkedIds] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(BOOKMARKS_KEY) ?? '[]');
    } catch {
      return [];
    }
  });
  const [savedOnly, setSavedOnly] = useState<boolean>(false);
  // Briefly shows a tick on the card whose frame was just added to the cart
  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  // Free-text question sent to Gemini from the navbar's AI search button
  const [aiQuery, setAiQuery] = useState<string>('');

  // AI & Modals
  const [faceAnalysis, setFaceAnalysis] = useState<FaceAnalysisResult | null>(null);
  const [isLensConfiguratorOpen, setIsLensConfiguratorOpen] = useState<boolean>(false);
  const [isBagOpen, setIsBagOpen] = useState<boolean>(false);
  const [isVaultOpen, setIsVaultOpen] = useState<boolean>(false);
  const [isAuthOpen, setIsAuthOpen] = useState<boolean>(false);
  // Product the AI try-on starts with (from a frame's detail page); none when opened from the footer
  const [aiTryOnFrame, setAiTryOnFrame] = useState<OpticalFrame | null>(null);

  // Cart & Orders State
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  // Orders placed by this visitor (shown in their vault) vs. every order (admin portal only)
  const [myOrders, setMyOrders] = useState<Order[]>([]);
  const [allOrders, setAllOrders] = useState<Order[]>([]);
  // Custom frame designs sent to BJ Homemade (admin portal only)
  const [customDesigns, setCustomDesigns] = useState<CustomDesignRequest[]>([]);

  // Auth User
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean>(false);

  // Admin access and admin data follow the signed-in user
  const applyUser = async (usr: User | null) => {
    setCurrentUser(usr);
    if (usr) void saveUserProfile(usr);
    const admin = await checkIsAdmin(usr);
    setIsAdmin(admin);
    setAllOrders(admin ? await fetchAllOrders().catch(() => []) : []);
    setCustomDesigns(admin ? await fetchCustomDesigns().catch(() => []) : []);
  };

  // Clicking the verification link happens in another tab and doesn't trigger onAuthStateChanged,
  // so recheck when the visitor comes back to this tab
  const needsVerification = Boolean(
    currentUser && !currentUser.emailVerified && currentUser.providerData.some((p) => p.providerId === 'password')
  );
  const [verifyNotice, setVerifyNotice] = useState<string | null>(null);
  const recheckVerification = async () => {
    const usr = await refreshCurrentUser().catch(() => null);
    await applyUser(usr);
    setVerifyNotice(usr?.emailVerified ? null : 'Email belum terverifikasi. Buka link di email, lalu coba lagi.');
  };
  useEffect(() => {
    if (!needsVerification) return;
    const onFocus = () => void recheckVerification();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [needsVerification]);

  // Load Catalog from Firestore
  useEffect(() => {
    fetchCatalogFrames().then((loaded) => {
      if (loaded && loaded.length > 0) {
        setFrames(loaded);
        setSelectedFrame(loaded[0]);
      }
    });

    const unsubscribe = onAuthStateChanged(auth, applyUser);

    return () => unsubscribe();
  }, []);

  // Leave the merchant portal if the user signs out or is not an admin
  useEffect(() => {
    if (activeView === 'seller' && !isAdmin) setActiveView('catalog');
  }, [activeView, isAdmin]);

  // Filtered frames
  const filteredFrames = frames
    .filter((f) => {
      const matchSearch =
        f.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
        f.material.toLowerCase().includes(searchQuery.toLowerCase());
      const matchShape = shapeFilter === 'All' || f.shape === shapeFilter;
      const matchMat = materialFilter === 'All' || f.material === materialFilter;
      const matchSaved = !savedOnly || bookmarkedIds.includes(f.id);
      return matchSearch && matchShape && matchMat && matchSaved;
    })
    .sort((a, b) => {
      // Best match first once we know the face shape; otherwise keep catalog order
      if (!userFaceShape) return 0;
      const scoreA = calculateFaceFrameMatchScore(userFaceShape, a.shape).score;
      const scoreB = calculateFaceFrameMatchScore(userFaceShape, b.shape).score;
      return scoreB - scoreA;
    });

  // Cart operations
  const handleAddToCart = (frame: OpticalFrame, color: any, lensConfig: any, totalPrice: number) => {
    const newItem: CartItem = {
      id: 'cart-' + Date.now(),
      frame,
      selectedColor: color,
      lensConfig,
      calculatedPrice: totalPrice,
      quantity: 1,
    };
    setCartItems((prev) => [...prev, newItem]);
    setIsBagOpen(true);
  };

  // Buying from a card or the detail page orders the frame alone; lenses are set up
  // through "Atur Lensa Resep" on the detail page
  const addFrameOnly = (frame: OpticalFrame, color: FrameColorOption, openBag: boolean) => {
    setCartItems((prev) => [
      ...prev,
      {
        id: 'cart-' + Date.now(),
        frame,
        selectedColor: color,
        lensConfig: FRAME_ONLY_LENS,
        calculatedPrice: frame.price,
        quantity: 1,
      },
    ]);
    if (openBag) {
      setIsBagOpen(true);
    } else {
      setJustAddedId(frame.id);
      setTimeout(() => setJustAddedId((cur) => (cur === frame.id ? null : cur)), 1500);
    }
  };

  const toggleBookmark = (frameId: string) => {
    setBookmarkedIds((prev) => {
      const next = prev.includes(frameId) ? prev.filter((id) => id !== frameId) : [...prev, frameId];
      try {
        localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(next));
      } catch {
        // Storage can be unavailable (private mode); the bookmark still holds for this visit
      }
      return next;
    });
  };

  const openDetail = (frame: OpticalFrame) => {
    setSelectedFrame(frame);
    setActiveView('detail');
    window.scrollTo({ top: 0 });
  };

  const handleRemoveCartItem = (id: string) => {
    setCartItems((prev) => prev.filter((it) => it.id !== id));
  };

  const handleUpdateCartQuantity = (id: string, qty: number) => {
    setCartItems((prev) => prev.map((it) => (it.id === id ? { ...it, quantity: qty } : it)));
  };

  // Compare Bench
  const handleAddToCompare = (frame: OpticalFrame) => {
    if (comparedFrames.some((f) => f.id === frame.id)) return;
    if (comparedFrames.length >= 4) {
      setComparedFrames([...comparedFrames.slice(1), frame]);
    } else {
      setComparedFrames([...comparedFrames, frame]);
    }
    setActiveView('compare');
  };

  // From the detail page: add or remove without leaving the page
  const handleToggleCompare = (frame: OpticalFrame) => {
    setComparedFrames((prev) =>
      prev.some((f) => f.id === frame.id)
        ? prev.filter((f) => f.id !== frame.id)
        : [...(prev.length >= 4 ? prev.slice(1) : prev), frame]
    );
  };

  const handleRemoveFromCompare = (frameId: string) => {
    setComparedFrames((prev) => prev.filter((f) => f.id !== frameId));
  };

  // Merchant portal writes: update the UI optimistically, roll back if Firestore rejects it
  const handleSaveFrame = async (updated: OpticalFrame, isNew: boolean) => {
    const previous = frames;
    setFrames((prev) => (isNew ? [updated, ...prev] : prev.map((f) => (f.id === updated.id ? updated : f))));
    try {
      await saveFrameToDb(updated);
    } catch (e) {
      console.error(e);
      setFrames(previous);
      alert('Frame gagal disimpan. Periksa akses admin Anda lalu coba lagi.');
    }
  };

  const handleUpdateOrderStatus = async (orderId: string, status: OrderStatus) => {
    const previous = allOrders;
    setAllOrders((prev) => prev.map((o) => (o.id === orderId ? { ...o, status } : o)));
    try {
      await updateOrderStatusInDb(orderId, status);
    } catch (e) {
      console.error(e);
      setAllOrders(previous);
      alert('Status pesanan gagal diperbarui. Silakan coba lagi.');
    }
  };

  const handleUpdateDesignStatus = async (designId: string, status: CustomDesignStatus) => {
    const previous = customDesigns;
    setCustomDesigns((prev) => prev.map((d) => (d.id === designId ? { ...d, status } : d)));
    try {
      await updateCustomDesignStatus(designId, status);
    } catch (e) {
      console.error(e);
      setCustomDesigns(previous);
      alert('Status desain gagal diperbarui. Silakan coba lagi.');
    }
  };

  // Auth toggle
  // Signed out: choose Google or email and password. Signed in, the profile menu has "Keluar".
  const handleAuthAction = () => setIsAuthOpen(true);

  // AR try-on and the 3D inspector start from a chosen frame (card buttons), so they aren't nav items
  const navItems: { view: typeof activeView; label: string }[] = [
    { view: 'catalog', label: 'Koleksi' },
    ...(isAdmin ? [{ view: 'seller' as const, label: 'Portal Toko' }] : []),
  ];

  return (
    // overflow-x-clip: the hero cards spread past the screen edge as they fade out on scroll
    <div className="min-h-screen bg-canvas text-ink flex flex-col font-sans overflow-x-clip">
      {/* Main Navigation Header */}
      <header className="sticky top-0 z-40 bg-white/85 backdrop-blur-xl border-b border-line">
        <div className="max-w-7xl mx-auto px-4 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center shrink-0">
            <button onClick={() => setActiveView('home')} aria-label="Beranda frameai" className="flex items-center gap-2 text-left">
              <FrameAILogo className="h-6 w-auto text-ink" />
              <span className="hidden sm:inline text-xl font-medium tracking-[-0.04em] text-ink">frameai</span>
            </button>
          </div>

          {/* Search: Enter filters Koleksi; the AI button asks Gemini in natural language */}
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              setActiveView('catalog');
            }}
            className="relative flex-1 max-w-xl"
          >
            <Search className="w-4 h-4 text-muted absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              aria-label="Cari frame"
              placeholder="Cari frame, atau tanya AI..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (activeView !== 'catalog' && e.target.value) setActiveView('catalog');
              }}
              className="w-full h-10 pl-10 pr-12 rounded-full bg-soft text-sm text-ink placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-ink [&::-webkit-search-cancel-button]:hidden"
            />
            <button
              type="button"
              onClick={() => {
                setAiQuery(searchQuery.trim());
                setActiveView('finder');
              }}
              aria-label="Cari dengan AI"
              title={searchQuery.trim() ? 'Tanya AI tentang pencarian ini' : 'Cari dengan AI'}
              className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-ink hover:bg-ink-soft text-white flex items-center justify-center transition-colors"
            >
              <Sparkles className="w-4 h-4" />
            </button>
          </form>

          <div className="flex items-center gap-2 shrink-0">
            {navItems.map((item) => {
              const Icon = item.view === 'seller' ? Store : LayoutGrid;
              return (
                <button
                  key={item.view}
                  onClick={() => setActiveView(item.view)}
                  aria-label={item.label}
                  title={item.label}
                  aria-current={activeView === item.view ? 'page' : undefined}
                  className={`w-9 h-9 rounded-full border flex items-center justify-center transition-colors ${
                    activeView === item.view ? 'border-ink bg-ink text-white' : 'border-line hover:bg-soft text-ink'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                </button>
              );
            })}

            <button
              onClick={() => setIsBagOpen(true)}
              aria-label="Buka Keranjang Belanja"
              className="relative w-9 h-9 rounded-full border border-line hover:bg-soft text-ink flex items-center justify-center transition-colors"
            >
              <ShoppingBag className="w-4 h-4" />
              {cartItems.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-ink text-white text-[10px] font-medium flex items-center justify-center tabular-nums">
                  {cartItems.reduce((a, b) => a + b.quantity, 0)}
                </span>
              )}
            </button>

            {currentUser ? (
              <ProfileMenu
                user={currentUser}
                role={isSuperAdmin(currentUser) ? 'superadmin' : isAdmin ? 'admin' : null}
                favoritesCount={bookmarkedIds.length}
                onOpenOrders={() => setIsVaultOpen(true)}
                onOpenFavorites={() => {
                  setSavedOnly(true);
                  setActiveView('catalog');
                  window.scrollTo({ top: 0 });
                }}
                onOpenPortal={() => setActiveView('seller')}
                onSignOut={() => {
                  void logoutUser();
                  if (activeView === 'seller') setActiveView('home');
                }}
              />
            ) : (
              <button
                onClick={handleAuthAction}
                className="flex items-center gap-1.5 h-9 px-3 rounded-full text-sm text-muted hover:text-ink whitespace-nowrap transition-colors"
              >
                <UserIcon className="w-4 h-4" />
                <span className="hidden sm:inline">Masuk</span>
              </button>
            )}
          </div>
        </div>

      </header>

      {/* Main Content Area */}
      <main className="flex-1 max-w-7xl mx-auto w-full px-4 lg:px-8 py-10 space-y-12">
        {needsVerification && (
          <div className="rounded-2xl bg-sage-tint px-5 py-4 flex flex-wrap items-center gap-3 text-sm text-ink">
            <span className="flex-1 min-w-60">
              Verifikasi email <strong className="font-medium">{currentUser?.email}</strong> lewat link yang kami kirim. Akses
              admin baru aktif setelah email terverifikasi.
              {verifyNotice && <span className="block text-muted mt-1">{verifyNotice}</span>}
            </span>
            <button
              onClick={() => resendVerification().then(() => setVerifyNotice('Link verifikasi dikirim ulang. Cek juga folder spam.')).catch(() => setVerifyNotice('Gagal mengirim. Coba lagi beberapa menit lagi.'))}
              className="h-9 px-4 rounded-full border border-ink/20 hover:border-ink"
            >
              Kirim ulang
            </button>
            <button onClick={recheckVerification} className="h-9 px-4 rounded-full bg-ink text-white hover:bg-ink-soft">
              Sudah verifikasi
            </button>
          </div>
        )}

        <Suspense fallback={<div className="py-24 text-center text-sm text-faint">Memuat...</div>}>
        {/* VIEW 0: Landing page */}
        {activeView === 'home' && (
          <LandingHero
            frames={frames}
            onOpenCatalog={() => {
              setActiveView('catalog');
              window.scrollTo({ top: 0 });
            }}
            onOpenFinder={() => {
              setAiQuery('');
              setActiveView('finder');
            }}
            onOpenCustom={() => {
              setActiveView('custom');
              window.scrollTo({ top: 0 });
            }}
          />
        )}

        {/* VIEW 1: Catalog, focused on choosing frames */}
        {activeView === 'catalog' && (
          <div className="space-y-10">
            <CatalogBanners
              onOpenCustom={() => {
                setActiveView('custom');
                window.scrollTo({ top: 0 });
              }}
              onOpenTryOn={() => setActiveView('ar_tryon')}
              onOpenPartner={() => {
                // The maker's section lives on the landing page
                setActiveView('home');
                setTimeout(() => document.getElementById('partner-title')?.scrollIntoView({ block: 'center' }), 300);
              }}
            />

            {/* Catalog */}
            <section className="space-y-8">
              <div className="space-y-6">
                <div className="space-y-2">
                  <h2 className="text-3xl md:text-4xl font-normal tracking-[-0.04em] text-ink">Koleksi</h2>
                  <p className="text-muted">
                    {userFaceShape
                      ? `${filteredFrames.length} frame, diurutkan dari yang paling cocok untuk wajah ${faceShapeLabel(userFaceShape).toLowerCase()}.`
                      : `${filteredFrames.length} frame. Pilih bentuk wajahmu untuk melihat skor kecocokan.`}
                  </p>
                </div>

                {/* Face shape: drives match scores and best-match sorting; tap again to clear */}
                <div className="flex flex-wrap items-center gap-3">
                  <span className="text-sm text-muted">Bentuk wajah</span>
                  <div className="flex gap-1 p-1 rounded-full bg-soft max-w-full overflow-x-auto no-scrollbar">
                    {(['Oval', 'Square', 'Round', 'Heart', 'Diamond'] as FaceShape[]).map((shape) => (
                      <button
                        key={shape}
                        onClick={() => setUserFaceShape((cur) => (cur === shape ? null : shape))}
                        aria-pressed={userFaceShape === shape}
                        className={`shrink-0 px-4 py-1.5 rounded-full text-sm transition-all ${
                          userFaceShape === shape ? 'bg-white text-ink shadow-card' : 'text-muted hover:text-ink'
                        }`}
                      >
                        {faceShapeLabel(shape)}
                      </button>
                    ))}
                  </div>
                  <button
                    onClick={() => {
                    setAiQuery('');
                    setActiveView('finder');
                  }}
                    className="flex items-center gap-1.5 text-sm text-sage hover:text-ink"
                  >
                    <Sparkles className="w-4 h-4" />
                    Belum tahu? Cari dengan AI
                  </button>
                </div>

                {/* Filters stay on one row; on phones the row scrolls sideways. Text search lives in the navbar. */}
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar -mx-4 px-4 sm:mx-0 sm:px-0">
                  <select
                    aria-label="Filter frame berdasarkan bentuk"
                    value={shapeFilter}
                    onChange={(e) => setShapeFilter(e.target.value)}
                    className="shrink-0 h-10 px-4 rounded-full bg-soft text-sm text-ink focus:outline-none"
                  >
                    <option value="All">Semua bentuk</option>
                    {/* Only the shapes the catalog actually has */}
                    {[...new Set(frames.map((f) => f.shape))].map((shape) => (
                      <option key={shape} value={shape}>
                        {frameShapeLabel(shape)}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter frame berdasarkan material"
                    value={materialFilter}
                    onChange={(e) => setMaterialFilter(e.target.value)}
                    className="shrink-0 h-10 px-4 rounded-full bg-soft text-sm text-ink focus:outline-none"
                  >
                    <option value="All">Semua material</option>
                    <option value="Sonokeling">Kayu Sonokeling</option>
                    <option value="Jati">Kayu Jati</option>
                  </select>
                  <button
                    onClick={() => setSavedOnly((v) => !v)}
                    aria-pressed={savedOnly}
                    className={`shrink-0 h-10 px-4 rounded-full text-sm flex items-center gap-1.5 transition-colors ${
                      savedOnly ? 'bg-ink text-white' : 'bg-soft text-ink'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${savedOnly ? 'fill-current' : ''}`} />
                    Favorit ({bookmarkedIds.length})
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {filteredFrames.map((frame, idx) => {
                  const match = userFaceShape ? calculateFaceFrameMatchScore(userFaceShape, frame.shape) : null;
                  // Rotate through the soft panel tints like an editorial grid
                  const tint = ['bg-sand', 'bg-mist', 'bg-sage-tint', 'bg-stone'][idx % 4];

                  const saved = bookmarkedIds.includes(frame.id);
                  const added = justAddedId === frame.id;

                  return (
                    // The whole card opens the detail page; its buttons act on their own
                    <article
                      key={frame.id}
                      onClick={() => openDetail(frame)}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          openDetail(frame);
                        }
                      }}
                      tabIndex={0}
                      aria-label={`Lihat detail ${frame.name}`}
                      className="group rounded-3xl border border-line bg-white overflow-hidden flex flex-col transition-shadow hover:shadow-float cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                    >
                      <div className={`relative ${tint} p-5 pb-0`}>
                        {match && (
                          <span className="inline-block mb-4 px-2.5 py-1 rounded-full bg-white/90 text-xs text-ink">
                            Cocok {match.score}%
                          </span>
                        )}
                        <div className="relative aspect-[4/3] rounded-t-2xl overflow-hidden shadow-card">
                          <img
                            src={frame.imageUrl}
                            alt={frame.name}
                            className="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-500"
                          />
                          {/* Favourite, like marketplaces: a heart on the photo, red once saved */}
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleBookmark(frame.id);
                            }}
                            aria-pressed={saved}
                            aria-label={saved ? `Hapus ${frame.name} dari favorit` : `Tambah ${frame.name} ke favorit`}
                            className="absolute top-3 right-3 w-10 h-10 rounded-full bg-white/90 hover:bg-white shadow-card flex items-center justify-center transition-colors"
                          >
                            <Heart className={`w-4 h-4 ${saved ? 'fill-red-500 text-red-500' : 'text-ink'}`} />
                          </button>
                        </div>
                      </div>

                      <div className="p-5 flex-1 flex flex-col gap-4">
                        <div className="space-y-1">
                          <span className="text-xs text-muted">{materialLabel(frame.material)}</span>
                          <h3 className="text-xl font-normal tracking-[-0.03em] text-ink">{frame.name}</h3>
                        </div>

                        <div className="flex items-center gap-1.5">
                          {frame.colors.map((c) => (
                            <span
                              key={c.name}
                              title={c.name}
                              className="w-4 h-4 rounded-full ring-1 ring-black/10"
                              style={{ backgroundColor: c.hex }}
                            />
                          ))}
                          <span className="ml-auto text-base tabular-nums text-ink">{formatRupiah(frame.price)}</span>
                        </div>

                        {/* Buying is the main action; adding to the cart sits beside it */}
                        <div className="mt-auto pt-4 border-t border-line flex items-center gap-2">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              addFrameOnly(frame, frame.colors[0], true);
                            }}
                            disabled={frame.stock <= 0}
                            className="flex-1 h-11 rounded-full bg-ink hover:bg-ink-soft disabled:opacity-50 text-white text-sm font-medium shadow-card flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <ShoppingBag className="w-4 h-4" />
                            Beli sekarang
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              addFrameOnly(frame, frame.colors[0], false);
                            }}
                            disabled={frame.stock <= 0}
                            title="Tambah ke keranjang"
                            aria-label={`Tambah ${frame.name} ke keranjang`}
                            className={`w-11 h-11 rounded-full border flex items-center justify-center transition-colors disabled:opacity-50 ${
                              added ? 'border-sage bg-sage-tint text-sage' : 'border-line hover:border-ink text-ink'
                            }`}
                          >
                            {added ? <Check className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* Shortcut back to the comparison once frames have been added from Koleksi */}
        {(activeView === 'catalog' || activeView === 'detail') && comparedFrames.length > 0 && (
          <button
            onClick={() => setActiveView('compare')}
            className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30 h-12 pl-5 pr-2 rounded-full bg-ink text-white text-sm font-medium shadow-float flex items-center gap-3"
          >
            Bandingkan {comparedFrames.length} frame
            <span className="w-8 h-8 rounded-full bg-white text-ink flex items-center justify-center">
              <ArrowUpRight className="w-4 h-4" />
            </span>
          </button>
        )}

        {/* Frame detail: try-on, 3D, lenses and comparing live here, not on the card */}
        {activeView === 'detail' && (
          <FrameDetailView
            frame={selectedFrame}
            allFrames={frames}
            userFaceShape={userFaceShape}
            userPd={faceAnalysis?.estimatedPd}
            isCompared={comparedFrames.some((f) => f.id === selectedFrame.id)}
            isBookmarked={bookmarkedIds.includes(selectedFrame.id)}
            backLabel="Kembali ke Koleksi"
            onBack={() => setActiveView('catalog')}
            onSelectFaceShape={setUserFaceShape}
            onOpenFinder={() => {
              setAiQuery('');
              setActiveView('finder');
            }}
            onDirectCheckout={(f, color) => addFrameOnly(f, color, true)}
            onQuickAddToCart={(f, color) => addFrameOnly(f, color, false)}
            onConfigureLenses={(f) => {
              setSelectedFrame(f);
              setIsLensConfiguratorOpen(true);
            }}
            onTryOnAr={(f) => {
              setSelectedFrame(f);
              setActiveView('ar_tryon');
            }}
            onToggleCompare={handleToggleCompare}
            onTryOnAi={(f) => {
              setAiTryOnFrame(f);
              setActiveView('ai_tryon');
              window.scrollTo({ top: 0 });
            }}
            onToggleBookmark={(f) => toggleBookmark(f.id)}
            onSelectRelatedFrame={openDetail}
          />
        )}

        {/* VIEW 2: Real-time Live AR Try-On */}
        {activeView === 'ar_tryon' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-3xl md:text-4xl font-normal tracking-[-0.04em] text-ink">Cermin Fitting Augmented Reality</h2>
                <p className="text-xs text-muted">
                  Pelacakan titik wajah terkalibrasi lewat kamera live atau foto model.
                </p>
              </div>
              <button
                onClick={() => setActiveView('catalog')}
                className="px-4 py-2 rounded-full bg-white border border-line text-xs text-body hover:text-ink"
              >
                Kembali ke Katalog
              </button>
            </div>

            <ARFaceTryOn
              frames={frames}
              activeFrame={selectedFrame}
              onSelectFrame={setSelectedFrame}
              userPd={faceAnalysis?.estimatedPd || 63}
            />
          </div>
        )}

        {/* VIEW 3: Interactive 3D Frame Inspection Studio */}
        {activeView === '3d_studio' && (
          <div className="space-y-8">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-3xl md:text-4xl font-normal tracking-[-0.04em] text-ink">Inspeksi Optik 3D Presisi</h2>
                <p className="text-xs text-muted">
                  Putar 360°, periksa bentuk frame kayu, ganti lapisan lensa, dan lihat dimensi dalam milimeter.
                </p>
              </div>
              <button
                onClick={() => setActiveView('catalog')}
                className="px-4 py-2 rounded-full bg-white border border-line text-xs text-body hover:text-ink"
              >
                Kembali ke Katalog
              </button>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-8">
                <LazyThreeFrameCanvas
                  frame={selectedFrame}
                  selectedColor={selectedFrame.colors[0]}
                  lensTint="clear"
                />
              </div>

              <div className="lg:col-span-4 rounded-3xl bg-white border border-line p-6 space-y-6">
                <div>
                  <span className="text-[10px] font-medium text-sage">
                    Spesifikasi Optik
                  </span>
                  <h3 className="font-normal tracking-[-0.03em] text-2xl text-ink mt-1">{selectedFrame.name}</h3>
                  <p className="text-xs text-muted mt-1">{selectedFrame.description}</p>
                </div>

                <div className="space-y-2 text-xs border-y border-line py-4 tabular-nums">
                  <div className="flex justify-between text-body">
                    <span>Bentuk:</span>
                    <span className="text-ink font-sans">{frameShapeLabel(selectedFrame.shape)}</span>
                  </div>
                  <div className="flex justify-between text-body">
                    <span>Material:</span>
                    <span className="text-ink font-sans">{materialLabel(selectedFrame.material)}</span>
                  </div>
                  <div className="flex justify-between text-body">
                    <span>Berat:</span>
                    <span className="text-ink">{selectedFrame.weightGrams} gram</span>
                  </div>
                  <div className="flex justify-between text-body">
                    <span>Lebar Lensa:</span>
                    <span className="text-ink">{selectedFrame.dimensions.lensWidth} mm</span>
                  </div>
                  <div className="flex justify-between text-body">
                    <span>Lebar Bridge:</span>
                    <span className="text-ink">{selectedFrame.dimensions.bridgeWidth} mm</span>
                  </div>
                  <div className="flex justify-between text-body">
                    <span>Lebar Total:</span>
                    <span className="text-ink">{selectedFrame.dimensions.totalWidth} mm</span>
                  </div>
                </div>

                <div className="space-y-2">
                  <button
                    onClick={() => setIsLensConfiguratorOpen(true)}
                    className="w-full py-3 px-4 rounded-full bg-ink hover:bg-ink-soft text-white font-medium text-xs flex items-center justify-center gap-2 shadow-card transition-colors"
                  >
                    <Eye className="w-4 h-4" />
                    Atur Lensa Resep ({formatRupiah(selectedFrame.price)})
                  </button>

                  <button
                    onClick={() => setActiveView('ar_tryon')}
                    className="w-full py-3 px-4 rounded-full bg-soft-strong hover:bg-line-strong text-ink font-medium text-xs flex items-center justify-center gap-2 transition-colors"
                  >
                    <Camera className="w-4 h-4 text-sage" />
                    Coba dengan AR Live
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* VIEW 4: Comparison Bench */}
        {activeView === 'compare' && (
          <FrameComparisonBench
            allFrames={frames}
            comparedFrames={comparedFrames}
            onAddFrame={(f) => setComparedFrames((prev) => (prev.some((p) => p.id === f.id) ? prev : [...prev, f]))}
            onBrowseCatalog={() => setActiveView('catalog')}
            onRemoveFrame={handleRemoveFromCompare}
            onSelectFrameForTryOn={(f) => {
              setSelectedFrame(f);
              setActiveView('ar_tryon');
            }}
            onConfigureLenses={(f) => {
              setSelectedFrame(f);
              setIsLensConfiguratorOpen(true);
            }}
            userFaceShape={userFaceShape ?? undefined}
          />
        )}

        {/* VIEW 5: Cari dengan AI (questionnaire → face scan → Gemini picks) */}
        {activeView === 'finder' && (
          <AIFrameFinder
            key={aiQuery || 'guided'}
            aiQuery={aiQuery || undefined}
            frames={frames}
            faceAnalysis={faceAnalysis}
            onScanResult={(res) => {
              setFaceAnalysis(res);
              setUserFaceShape(res.faceShape);
            }}
            onPickFaceShape={(shape) => setUserFaceShape(shape)}
            onSelectFrameForTryOn={(f) => {
              setSelectedFrame(f);
              setActiveView('ar_tryon');
            }}
            onConfigureLenses={(f) => {
              setSelectedFrame(f);
              setIsLensConfiguratorOpen(true);
            }}
          />
        )}

        {/* VIEW 6: Custom wooden frame for BJ Homemade's cutting machine */}
        {activeView === 'custom' && (
          <CustomFrameDesigner
            faceAnalysis={faceAnalysis}
            onScanResult={(res) => {
              setFaceAnalysis(res);
              setUserFaceShape(res.faceShape);
            }}
            isAdmin={isAdmin}
          />
        )}

        {/* AI try-on: the visitor's photo with any product, made by a Gemini image model */}
        {activeView === 'ai_tryon' && (
          <AITryOnView
            key={aiTryOnFrame?.id ?? 'any'}
            frames={frames}
            initialFrame={aiTryOnFrame}
            onOpenArTryOn={() => {
              if (aiTryOnFrame) setSelectedFrame(aiTryOnFrame);
              setActiveView('ar_tryon');
            }}
          />
        )}

        {/* VIEW 7: Real-size frame on a printed card */}
        {activeView === 'real_size' && (
          <RealSizeViewer
            frames={frames}
            initialModelId={new URLSearchParams(window.location.search).get(REAL_SIZE_PARAM) ?? undefined}
            onTryOnFace={() => setActiveView('ar_tryon')}
          />
        )}

        {/* VIEW 8: Merchant Portal */}
        {activeView === 'seller' && isAdmin && (
          <SellerOperationsPortal
            frames={frames}
            orders={allOrders}
            onUpdateFrameStock={(id, newStock) => {
              const frame = frames.find((f) => f.id === id);
              if (frame) handleSaveFrame({ ...frame, stock: newStock }, false);
            }}
            onAddNewFrame={(newFrame) => handleSaveFrame(newFrame, true)}
            onUpdateOrderStatus={handleUpdateOrderStatus}
            customDesigns={customDesigns}
            onUpdateDesignStatus={handleUpdateDesignStatus}
            isSuperAdmin={isSuperAdmin(currentUser)}
          />
        )}
        </Suspense>
      </main>

      {/* Footer */}
      <footer className="mt-auto border-t border-line">
        <div className="max-w-7xl mx-auto px-4 lg:px-8 py-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6 text-sm text-muted">
          <div className="flex items-center gap-2">
            <FrameAILogo className="h-5 w-auto text-ink" />
            <span className="text-lg font-medium tracking-[-0.04em] text-ink">frameai</span>
            <span className="ml-2">Kacamata yang pas, dibantu AI. © 2026</span>
          </div>

          <div className="flex flex-wrap items-center gap-6">
            <button onClick={() => setActiveView('home')} className="hover:text-ink transition-colors">
              Beranda
            </button>
            {navItems.map((item) => (
              <button key={item.view} onClick={() => setActiveView(item.view)} className="hover:text-ink transition-colors">
                {item.label}
              </button>
            ))}
            <button onClick={() => {
                    setAiQuery('');
                    setActiveView('finder');
                  }} className="hover:text-ink transition-colors">
              Cari dengan AI
            </button>
            <button
              onClick={() => {
                setAiTryOnFrame(null);
                setActiveView('ai_tryon');
                window.scrollTo({ top: 0 });
              }}
              className="hover:text-ink transition-colors"
            >
              Coba pakai (AI)
            </button>
            <button onClick={() => setActiveView('real_size')} className="hover:text-ink transition-colors">
              Ukuran asli
            </button>
            <button onClick={() => setIsVaultOpen(true)} className="hover:text-ink transition-colors">
              Look & pesanan saya
            </button>
          </div>
        </div>
      </footer>

      {/* Modals & Drawers */}
      <LensConfiguratorModal
        frame={selectedFrame}
        isOpen={isLensConfiguratorOpen}
        onClose={() => setIsLensConfiguratorOpen(false)}
        onAddToCart={handleAddToCart}
      />

      <ShoppingBagDrawer
        isOpen={isBagOpen}
        onClose={() => setIsBagOpen(false)}
        items={cartItems}
        onRemoveItem={handleRemoveCartItem}
        onUpdateQuantity={handleUpdateCartQuantity}
        onOrderPlaced={(newOrder) => {
          setMyOrders((prev) => [newOrder, ...prev]);
          if (isAdmin) setAllOrders((prev) => [newOrder, ...prev]);
          setCartItems([]);
        }}
      />

      <AuthModal isOpen={isAuthOpen} onClose={() => setIsAuthOpen(false)} />

      <UserSavedLooksModal
        isOpen={isVaultOpen}
        onClose={() => setIsVaultOpen(false)}
        orders={myOrders}
      />
    </div>
  );
}
