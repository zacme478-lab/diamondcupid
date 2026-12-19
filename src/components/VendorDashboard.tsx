import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CalendarDays,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Plus,
  Save,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  User,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isTransientFirestoreUnavailable,
  OperationType,
} from '../firebase';
import { formatNaira } from '../data/menuData';
import {
  DEFAULT_DAILY_SPECIALS,
  WEEKDAY_LABELS,
  WEEKDAY_SLUGS,
} from '../data/dailySpecialsDefaults';
import {
  DailySpecial,
  OrderContactRecord,
  OrderRating,
  OrderRecord,
  OrderStatusValue,
  ReferralClaim,
  ReferralSummary,
  SeasonalSpecial,
  SiteVisitRecord,
  StandConfig,
  VendorMenu,
  VendorMenuItem,
} from '../types/stand';
import { getLocalDateKey } from '../utils/visitorTracking';

interface VendorDashboardProps {
  standConfig: StandConfig;
  standConfigExistsInDb: boolean;
  onBackToStand: () => void;
}

const ADMIN_EMAIL = 'mmumu.bashir1@gmail.com';
const ANALYTICS_CHART_MARGIN = { top: 10, right: 16, left: -12, bottom: 4 };
const VENDOR_API_BASE = (
  (import.meta.env.VITE_API_BASE_URL as string | undefined) || ''
)
  .trim()
  .replace(/\/+$/, '');
const vendorApiUrl = (routePath: string) => `${VENDOR_API_BASE}${routePath}`;

type VendorTab = 'queue' | 'analytics' | 'menus' | 'specials' | 'reviews' | 'settings';
type StatusFilter = 'all' | 'pending_transfer' | 'cooking' | 'ready' | 'history';
type AnalyticsWindowDays = 7 | 14 | 30;

interface DailyTrafficPoint {
  dateKey: string;
  label: string;
  visitors: number;
  customers: number;
  conversionRate: number;
}

export function VendorDashboard({
  standConfig,
  standConfigExistsInDb,
  onBackToStand,
}: VendorDashboardProps) {
  const [user, setUser] = useState<User | null>(auth.currentUser);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState('');

  // Phone + PIN vendor session state (token held strictly in memory when backend API is active)
  const [vendorToken, setVendorToken] = useState<string | null>(null);
  const [vendorApiAvailable, setVendorApiAvailable] = useState(true);
  const [vendorStatusLoading, setVendorStatusLoading] = useState(true);
  const [vendorPinConfigured, setVendorPinConfigured] = useState(true);
  const [vendorEnvOverrideActive, setVendorEnvOverrideActive] = useState(false);
  const [vendorPhoneInput, setVendorPhoneInput] = useState('');
  const [vendorPinInput, setVendorPinInput] = useState('');
  const [vendorPinConfirmInput, setVendorPinConfirmInput] = useState('');
  const [showLoginPin, setShowLoginPin] = useState(false);
  const [vendorSubmitting, setVendorSubmitting] = useState(false);
  const [vendorAuthError, setVendorAuthError] = useState('');

  // Change PIN form state
  const [currentPinInput, setCurrentPinInput] = useState('');
  const [newPinInput, setNewPinInput] = useState('');
  const [confirmNewPinInput, setConfirmNewPinInput] = useState('');
  const [changingPin, setChangingPin] = useState(false);
  const [changePinFeedback, setChangePinFeedback] = useState('');
  const [changePinError, setChangePinError] = useState('');

  const [activeTab, setActiveTab] = useState<VendorTab>('queue');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [searchTerm, setSearchTerm] = useState('');

  const [rawOrders, setRawOrders] = useState<OrderRecord[]>([]);
  const [contactsByCode, setContactsByCode] = useState<
    Record<string, OrderContactRecord>
  >({});
  const [specials, setSpecials] = useState<SeasonalSpecial[]>([]);
  const [ratings, setRatings] = useState<OrderRating[]>([]);
  const [siteVisits, setSiteVisits] = useState<SiteVisitRecord[]>([]);
  const [vendorMenus, setVendorMenus] = useState<VendorMenu[]>([]);
  const [vendorMenuItems, setVendorMenuItems] = useState<VendorMenuItem[]>([]);
  const [analyticsDays, setAnalyticsDays] = useState<AnalyticsWindowDays>(14);
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [updatingOrderId, setUpdatingOrderId] = useState<string | null>(null);

  // Add New Menus & Dishes form state
  const [newMenuTitle, setNewMenuTitle] = useState('');
  const [newMenuSubtitle, setNewMenuSubtitle] = useState('');
  const [newMenuSortOrder, setNewMenuSortOrder] = useState('10');
  const [newMenuActive, setNewMenuActive] = useState(true);
  const [savingMenu, setSavingMenu] = useState(false);
  const [menuFormFeedback, setMenuFormFeedback] = useState('');

  const [selectedMenuId, setSelectedMenuId] = useState('');
  const [newItemName, setNewItemName] = useState('');
  const [newItemPortion, setNewItemPortion] = useState('');
  const [newItemDesc, setNewItemDesc] = useState('');
  const [newItemPrice, setNewItemPrice] = useState('1500');
  const [newItemActive, setNewItemActive] = useState(true);
  const [savingMenuItem, setSavingMenuItem] = useState(false);
  const [itemFormFeedback, setItemFormFeedback] = useState('');

  // Seasonal Specials form state
  const [specialTitle, setSpecialTitle] = useState('');
  const [specialTag, setSpecialTag] = useState('Limited Batch');
  const [specialPrice, setSpecialPrice] = useState('900');
  const [specialDesc, setSpecialDesc] = useState('');
  const [specialActive, setSpecialActive] = useState(true);
  const [savingSpecial, setSavingSpecial] = useState(false);
  const [specialFeedback, setSpecialFeedback] = useState('');

  // Daily Specials (7-day rotation) state
  const [dailySpecials, setDailySpecials] = useState<DailySpecial[]>([]);
  const [dailyDayIndex, setDailyDayIndex] = useState<number>(() => new Date().getDay());
  const [dailyTitle, setDailyTitle] = useState('');
  const [dailySubtitle, setDailySubtitle] = useState('');
  const [dailyBadge, setDailyBadge] = useState('');
  const [dailyPrice, setDailyPrice] = useState('');
  const [dailyOriginalPrice, setDailyOriginalPrice] = useState('');
  const [dailyDesc, setDailyDesc] = useState('');
  const [dailyImageUrl, setDailyImageUrl] = useState('');
  const [dailyActive, setDailyActive] = useState(true);
  const [savingDailySpecial, setSavingDailySpecial] = useState(false);
  const [dailyFeedback, setDailyFeedback] = useState('');

  // Settings form state
  const [formConfig, setFormConfig] = useState<StandConfig>(standConfig);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState('');

  useEffect(() => {
    setFormConfig(standConfig);
  }, [standConfig]);

  useEffect(() => {
    if (vendorMenus.length > 0) {
      const firstId = vendorMenus[0]?.id;
      if (firstId && !vendorMenus.some((m) => m.id === selectedMenuId)) {
        setSelectedMenuId(firstId);
      }
    } else if (selectedMenuId) {
      setSelectedMenuId('');
    }
  }, [vendorMenus, selectedMenuId]);

  const checkVendorAuthStatus = async () => {
    setVendorStatusLoading(true);
    try {
      const res = await fetch(vendorApiUrl('/api/vendor/auth-status'));
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('application/json')) {
        setVendorApiAvailable(false);
        setVendorAuthError('');
        return;
      }
      const data = (await res.json()) as {
        isConfigured?: boolean;
        envOverrideActive?: boolean;
      };
      if (typeof data?.isConfigured !== 'boolean') {
        setVendorApiAvailable(false);
        setVendorAuthError('');
        return;
      }
      setVendorApiAvailable(true);
      setVendorPinConfigured(Boolean(data.isConfigured));
      setVendorEnvOverrideActive(Boolean(data.envOverrideActive));
      setVendorAuthError('');
    } catch {
      setVendorApiAvailable(false);
      setVendorAuthError('');
    } finally {
      setVendorStatusLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetch(vendorApiUrl('/api/vendor/auth-status'))
      .then(async (res) => {
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) {
          return null;
        }
        const data = (await res.json()) as {
          isConfigured?: boolean;
          envOverrideActive?: boolean;
        };
        if (typeof data?.isConfigured !== 'boolean') {
          return null;
        }
        return data;
      })
      .then((data) => {
        if (!active) return;
        if (!data) {
          setVendorApiAvailable(false);
          setVendorAuthError('');
          return;
        }
        setVendorApiAvailable(true);
        setVendorPinConfigured(Boolean(data.isConfigured));
        setVendorEnvOverrideActive(Boolean(data.envOverrideActive));
      })
      .catch(() => {
        if (active) {
          setVendorApiAvailable(false);
          setVendorAuthError('');
        }
      })
      .finally(() => {
        if (active) setVendorStatusLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (current) => {
      setUser(current);
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  const isAdminUser =
    Boolean(user?.emailVerified) && user?.email === ADMIN_EMAIL;
  const isOwnerUser =
    Boolean(user?.emailVerified) &&
    (isAdminUser || !standConfigExistsInDb || standConfig.ownerUid === user?.uid);
  const hasVendorAccess = vendorApiAvailable
    ? Boolean(vendorToken)
    : authReady && Boolean(user) && isOwnerUser;

  // Subscribe to live orders & isolated contact details only when unlocked and cloud operator is verified
  useEffect(() => {
    if (!hasVendorAccess || !authReady || !user || !isOwnerUser) {
      setRawOrders([]);
      setContactsByCode({});
      setSiteVisits([]);
      setVendorMenus([]);
      setVendorMenuItems([]);
      setDailySpecials([]);
      return;
    }

    setOrdersLoading(true);
    const ordersCollection = collection(db, 'orders');
    const ordersQuery = isAdminUser
      ? query(ordersCollection, limit(500))
      : query(ordersCollection, where('standOwnerUid', '==', user.uid), limit(500));

    const contactsCollection = collection(db, 'orderContacts');
    const contactsQuery = isAdminUser
      ? query(contactsCollection, limit(500))
      : query(contactsCollection, where('standOwnerUid', '==', user.uid), limit(500));

    const specialsCollection = collection(db, 'specials');
    const specialsQuery = isAdminUser
      ? query(specialsCollection)
      : query(specialsCollection, where('ownerUid', '==', user.uid));

    const ratingsCollection = collection(db, 'orderRatings');
    const ratingsQuery = isAdminUser
      ? query(ratingsCollection, limit(500))
      : query(ratingsCollection, where('standOwnerUid', '==', user.uid), limit(500));

    const visitsCollection = collection(db, 'siteVisits');
    const visitsQuery = isAdminUser
      ? query(visitsCollection, limit(500))
      : query(visitsCollection, where('standOwnerUid', '==', user.uid), limit(500));

    const vendorMenusCollection = collection(db, 'vendorMenus');
    const vendorMenusQuery = isAdminUser
      ? query(vendorMenusCollection)
      : query(vendorMenusCollection, where('ownerUid', '==', user.uid));

    const vendorMenuItemsCollection = collection(db, 'vendorMenuItems');
    const vendorMenuItemsQuery = isAdminUser
      ? query(vendorMenuItemsCollection)
      : query(vendorMenuItemsCollection, where('ownerUid', '==', user.uid));

    const dailySpecialsCollection = collection(db, 'dailySpecials');
    const dailySpecialsQuery = isAdminUser
      ? query(dailySpecialsCollection)
      : query(dailySpecialsCollection, where('ownerUid', '==', user.uid));

    const unsubOrders = onSnapshot(
      ordersQuery,
      (snapshot) => {
        const list: OrderRecord[] = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...(docSnap.data() as OrderRecord),
        }));
        list.sort((a, b) => {
          const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return bSec - aSec;
        });
        setRawOrders(list);
        setOrdersLoading(false);
      },
      (error) => {
        setOrdersLoading(false);
        if (isTransientFirestoreUnavailable(error)) return;
        handleFirestoreError(error, OperationType.LIST, 'orders');
      }
    );

    const unsubContacts = onSnapshot(
      contactsQuery,
      (snapshot) => {
        const map: Record<string, OrderContactRecord> = {};
        snapshot.docs.forEach((docSnap) => {
          const data = docSnap.data() as OrderContactRecord;
          map[data.orderCode || docSnap.id] = data;
        });
        setContactsByCode(map);
      },
      (error) => {
        if (isTransientFirestoreUnavailable(error)) return;
        handleFirestoreError(error, OperationType.LIST, 'orderContacts');
      }
    );

    const unsubSpecials = onSnapshot(
      specialsQuery,
      (snapshot) => {
        const list: SeasonalSpecial[] = snapshot.docs.map((docSnap) => ({
          ...(docSnap.data() as Omit<SeasonalSpecial, 'id'>),
          id: docSnap.id,
        }));
        list.sort((a, b) => {
          const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return bSec - aSec;
        });
        setSpecials(list);
      },
      (error) => {
        if (isTransientFirestoreUnavailable(error)) return;
        handleFirestoreError(error, OperationType.LIST, 'specials');
      }
    );

    const unsubRatings = onSnapshot(
      ratingsQuery,
      (snapshot) => {
        const list: OrderRating[] = snapshot.docs.map(
          (docSnap) => docSnap.data() as OrderRating
        );
        list.sort((a, b) => {
          const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return bSec - aSec;
        });
        setRatings(list);
      },
      (error) => {
        if (isTransientFirestoreUnavailable(error)) return;
        handleFirestoreError(error, OperationType.LIST, 'orderRatings');
      }
    );

    const unsubVisits = onSnapshot(
      visitsQuery,
      (snapshot) => {
        const list: SiteVisitRecord[] = snapshot.docs.map(
          (docSnap) => docSnap.data() as SiteVisitRecord
        );
        setSiteVisits(list);
      },
      (error) => {
        if (isTransientFirestoreUnavailable(error)) return;
        handleFirestoreError(error, OperationType.LIST, 'siteVisits');
      }
    );

    const unsubVendorMenus = onSnapshot(
      vendorMenusQuery,
      (snapshot) => {
        const list: VendorMenu[] = snapshot.docs.map((docSnap) => ({
          ...(docSnap.data() as Omit<VendorMenu, 'id'>),
          id: docSnap.id,
        }));
        list.sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
        setVendorMenus(list);
      },
      (error) => {
        if (isTransientFirestoreUnavailable(error)) return;
        handleFirestoreError(error, OperationType.LIST, 'vendorMenus');
      }
    );

    const unsubVendorMenuItems = onSnapshot(
      vendorMenuItemsQuery,
      (snapshot) => {
        const list: VendorMenuItem[] = snapshot.docs.map((docSnap) => ({
          ...(docSnap.data() as Omit<VendorMenuItem, 'id'>),
          id: docSnap.id,
        }));
        list.sort((a, b) => {
          const aSec = (a.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          const bSec = (b.createdAt as { seconds?: number } | undefined)?.seconds ?? 0;
          return aSec - bSec;
        });
        setVendorMenuItems(list);
      },
      (error) => {
        if (isTransientFirestoreUnavailable(error)) return;
        handleFirestoreError(error, OperationType.LIST, 'vendorMenuItems');
      }
    );

    const unsubDailySpecials = onSnapshot(
      dailySpecialsQuery,
      (snapshot) => {
        const list: DailySpecial[] = snapshot.docs.map((docSnap) => ({
          ...(docSnap.data() as Omit<DailySpecial, 'id'>),
          id: docSnap.id,
        }));
        list.sort((a, b) => (a.dayOfWeek ?? 0) - (b.dayOfWeek ?? 0));
        setDailySpecials(list);
      },
      (error) => {
        if (isTransientFirestoreUnavailable(error)) return;
        handleFirestoreError(error, OperationType.LIST, 'dailySpecials');
      }
    );

    return () => {
      unsubOrders();
      unsubContacts();
      unsubSpecials();
      unsubRatings();
      unsubVisits();
      unsubVendorMenus();
      unsubVendorMenuItems();
      unsubDailySpecials();
    };
  }, [hasVendorAccess, authReady, user, isAdminUser, isOwnerUser]);

  useEffect(() => {
    const slug = WEEKDAY_SLUGS[dailyDayIndex];
    const fromDb = dailySpecials.find((d) => d.id === slug || d.dayOfWeek === dailyDayIndex);
    const preset = DEFAULT_DAILY_SPECIALS.find((d) => d.dayOfWeek === dailyDayIndex) || DEFAULT_DAILY_SPECIALS[0];
    const source = fromDb || preset;
    setDailyTitle(source.title);
    setDailySubtitle(source.subtitle);
    setDailyBadge(source.badge);
    setDailyPrice(String(source.priceNaira));
    setDailyOriginalPrice(String(source.originalPriceNaira || 0));
    setDailyDesc(source.description);
    setDailyImageUrl(source.imageUrl);
    setDailyActive(source.isActive);
  }, [dailyDayIndex, dailySpecials]);

  const ratingsByCode = useMemo(() => {
    const map: Record<string, OrderRating> = {};
    ratings.forEach((r) => {
      map[r.orderCode] = r;
    });
    return map;
  }, [ratings]);

  const averageRating = useMemo(() => {
    if (ratings.length === 0) return '0.0';
    const sum = ratings.reduce((acc, r) => acc + r.rating, 0);
    return (sum / ratings.length).toFixed(1);
  }, [ratings]);

  const orders = useMemo<OrderRecord[]>(() => {
    return rawOrders.map((order) => {
      const contact = contactsByCode[order.orderCode];
      return {
        ...order,
        customerName: contact?.customerName || order.customerName || 'Student',
        customerPhone: contact?.customerPhone || order.customerPhone || '',
        transferSenderName:
          contact?.transferSenderName || order.transferSenderName || 'Pending',
        transferNote: contact?.transferNote || order.transferNote || '',
      };
    });
  }, [rawOrders, contactsByCode]);

  const handleVendorBootstrapPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setVendorAuthError('');

    const pin = vendorPinInput.trim();
    const confirmPin = vendorPinConfirmInput.trim();
    if (!/^\d{4,8}$/.test(pin)) {
      setVendorAuthError('Enter a 4 to 8 number PIN.');
      return;
    }
    if (pin !== confirmPin) {
      setVendorAuthError('Your two PINs do not match.');
      return;
    }

    setVendorSubmitting(true);
    try {
      const res = await fetch(vendorApiUrl('/api/vendor/bootstrap-pin'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: vendorPhoneInput.trim(),
          pin,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setVendorApiAvailable(false);
        setVendorAuthError(
          'Phone and PIN cannot connect on this website because it was published without a server. Tap "Sign In with Owner Google" below instead.'
        );
        return;
      }
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setVendorAuthError(data.error || 'Could not save your PIN.');
        if (res.status === 409) {
          setVendorPinConfigured(true);
        }
        return;
      }
      setVendorToken(data.token);
      setVendorPinConfigured(true);
      setVendorPinInput('');
      setVendorPinConfirmInput('');
    } catch {
      setVendorApiAvailable(false);
      setVendorAuthError(
        'Could not reach the login server. Check your connection or tap "Sign In with Owner Google" below.'
      );
    } finally {
      setVendorSubmitting(false);
    }
  };

  const handleVendorPinLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setVendorAuthError('');

    const pin = vendorPinInput.trim();
    if (!/^\d{4,8}$/.test(pin)) {
      setVendorAuthError('Enter your 4 to 8 number PIN.');
      return;
    }

    setVendorSubmitting(true);
    try {
      const res = await fetch(vendorApiUrl('/api/vendor/login'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          phone: vendorPhoneInput.trim(),
          pin,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setVendorApiAvailable(false);
        setVendorAuthError(
          'Phone and PIN cannot connect on this website because it was published without a server. Tap "Sign In with Owner Google" below instead.'
        );
        return;
      }
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setVendorAuthError(data.error || 'Wrong phone number or PIN.');
        return;
      }
      setVendorApiAvailable(true);
      setVendorToken(data.token);
      setVendorPinInput('');
    } catch {
      setVendorApiAvailable(false);
      setVendorAuthError(
        'Could not reach the login server. Check your connection or tap "Sign In with Owner Google" below.'
      );
    } finally {
      setVendorSubmitting(false);
    }
  };

  const handleLockVendorDashboard = async () => {
    const token = vendorToken;
    setVendorToken(null);
    setVendorPinInput('');
    setChangePinFeedback('');
    setChangePinError('');
    if (!vendorApiAvailable) {
      await signOut(auth);
      return;
    }
    if (token) {
      try {
        await fetch(vendorApiUrl('/api/vendor/logout'), {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        });
      } catch {
        // Token cleared client-side regardless
      }
    }
  };

  const handleChangeVendorPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setChangePinFeedback('');
    setChangePinError('');

    if (!vendorToken) {
      setChangePinError('Unlock the dashboard first before changing your PIN.');
      return;
    }
    const currentPin = currentPinInput.trim();
    const nextPin = newPinInput.trim();
    const confirmNextPin = confirmNewPinInput.trim();

    if (!currentPin) {
      setChangePinError('Enter your current PIN.');
      return;
    }
    if (!/^\d{4,8}$/.test(nextPin)) {
      setChangePinError('New PIN must be 4 to 8 numbers.');
      return;
    }
    if (nextPin !== confirmNextPin) {
      setChangePinError('Your two new PINs do not match.');
      return;
    }

    setChangingPin(true);
    try {
      const res = await fetch(vendorApiUrl('/api/vendor/change-pin'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${vendorToken}`,
        },
        body: JSON.stringify({
          currentPin,
          newPin: nextPin,
        }),
      });
      const data = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !data.token) {
        setChangePinError(data.error || 'Unable to update Vendor PIN.');
        return;
      }
      setVendorToken(data.token);
      setCurrentPinInput('');
      setNewPinInput('');
      setConfirmNewPinInput('');
      setChangePinFeedback(
        'Vendor PIN updated! Use your new PIN next time you unlock the dashboard.'
      );
    } catch {
      setChangePinError('Network error while updating Vendor PIN.');
    } finally {
      setChangingPin(false);
    }
  };

  const handleConnectCloudSync = async () => {
    setAuthError('');
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (error) {
      const code = (error as { code?: string })?.code;
      if (code === 'auth/unauthorized-domain') {
        setAuthError(
          'This site domain is not yet authorized for Google Sign-In. Add your domain in Firebase Console → Authentication → Settings → Authorized domains.'
        );
        return;
      }
      setAuthError(
        error instanceof Error ? error.message : 'Unable to connect cloud database sync.'
      );
    }
  };

  const handleDisconnectCloudSync = async () => {
    await signOut(auth);
  };

  const handleTransitionStatus = async (
    order: OrderRecord,
    nextStatus: OrderStatusValue
  ) => {
    if (!hasVendorAccess || !user || !isOwnerUser) return;
    setUpdatingOrderId(order.orderCode);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'orders', order.orderCode), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'orderStatus', order.orderCode), {
        status: nextStatus,
        updatedAt: serverTimestamp(),
      });

      if (nextStatus === 'completed' || nextStatus === 'cancelled') {
        const claimRef = doc(db, 'referralClaims', order.orderCode);
        const claimSnap = await getDoc(claimRef);
        if (claimSnap.exists()) {
          const claim = claimSnap.data() as ReferralClaim;
          if (claim.status === 'pending') {
            if (nextStatus === 'completed') {
              batch.update(claimRef, {
                status: 'awarded',
                updatedAt: serverTimestamp(),
              });
              const referralRef = doc(db, 'referrals', claim.referralCode);
              const referralSnap = await getDoc(referralRef);
              if (referralSnap.exists()) {
                const existingSummary = referralSnap.data() as ReferralSummary;
                batch.update(referralRef, {
                  completedReferralsCount:
                    (existingSummary.completedReferralsCount || 0) + 1,
                  bonusPoints:
                    (existingSummary.bonusPoints || 0) + (claim.bonusPoints || 50),
                  lastCompletedOrderCode: order.orderCode,
                  updatedAt: serverTimestamp(),
                });
              } else {
                batch.set(referralRef, {
                  referralCode: claim.referralCode,
                  standOwnerUid: order.standOwnerUid,
                  completedReferralsCount: 1,
                  bonusPoints: claim.bonusPoints || 50,
                  lastCompletedOrderCode: order.orderCode,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            } else {
              batch.update(claimRef, {
                status: 'cancelled',
                updatedAt: serverTimestamp(),
              });
            }
          }
        }
      }

      await batch.commit();
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) {
        setAuthError('Cannot update order status right now (offline). Check your connection and try again.');
        return;
      }
      handleFirestoreError(
        error,
        OperationType.UPDATE,
        `orders/${order.orderCode}`
      );
    } finally {
      setUpdatingOrderId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isOwnerUser) {
      setSettingsFeedback('Connect the shop owner Google account above to save changes.');
      return;
    }
    setSettingsFeedback('');

    const cleanAcct = formConfig.accountNumber.replace(/\D/g, '');
    if (!/^[0-9]{10}$/.test(cleanAcct)) {
      setSettingsFeedback('Account number must be exactly 10 digits.');
      return;
    }

    if (
      formConfig.useExternalBookingLink &&
      !/^https?:\/\/.+/i.test(formConfig.externalBookingUrl.trim())
    ) {
      setSettingsFeedback(
        'Enter a valid https:// external booking URL when external redirect is enabled.'
      );
      return;
    }

    setSavingSettings(true);
    try {
      const ref = doc(db, 'standConfig', 'main');
      if (!standConfigExistsInDb) {
        await setDoc(ref, {
          standName: formConfig.standName.trim().slice(0, 80),
          campusLocation: formConfig.campusLocation.trim().slice(0, 120),
          isOpen: formConfig.isOpen,
          prepTimeMinutes: Math.min(120, Math.max(1, Number(formConfig.prepTimeMinutes) || 20)),
          bankName: formConfig.bankName.trim().slice(0, 80),
          accountNumber: cleanAcct,
          accountName: formConfig.accountName.trim().slice(0, 100),
          useExternalBookingLink: formConfig.useExternalBookingLink,
          externalBookingUrl: formConfig.externalBookingUrl.trim().slice(0, 300),
          ownerUid: user.uid,
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(ref, {
          standName: formConfig.standName.trim().slice(0, 80),
          campusLocation: formConfig.campusLocation.trim().slice(0, 120),
          isOpen: formConfig.isOpen,
          prepTimeMinutes: Math.min(120, Math.max(1, Number(formConfig.prepTimeMinutes) || 20)),
          bankName: formConfig.bankName.trim().slice(0, 80),
          accountNumber: cleanAcct,
          accountName: formConfig.accountName.trim().slice(0, 100),
          useExternalBookingLink: formConfig.useExternalBookingLink,
          externalBookingUrl: formConfig.externalBookingUrl.trim().slice(0, 300),
          updatedAt: serverTimestamp(),
        });
      }
      setSettingsFeedback('Stand settings & bank transfer details saved.');
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) {
        setSettingsFeedback('Cannot save settings right now (offline). Check your connection and try again.');
        return;
      }
      handleFirestoreError(error, OperationType.WRITE, 'standConfig/main');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleCreateSpecial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isOwnerUser) {
      setSpecialFeedback('Connect live cloud sync above to publish seasonal specials.');
      return;
    }
    setSpecialFeedback('');

    const title = specialTitle.trim().slice(0, 80);
    const tag = specialTag.trim().slice(0, 40) || 'Limited Batch';
    const description = specialDesc.trim().slice(0, 200);
    const priceNaira = Number(specialPrice);

    if (title.length < 2) {
      setSpecialFeedback('Enter a special title (at least 2 characters).');
      return;
    }
    if (description.length < 4) {
      setSpecialFeedback('Enter a short description (at least 4 characters).');
      return;
    }
    if (!Number.isFinite(priceNaira) || priceNaira < 50 || priceNaira > 50000) {
      setSpecialFeedback('Price must be between ₦50 and ₦50,000.');
      return;
    }

    setSavingSpecial(true);
    const newRef = doc(collection(db, 'specials'));
    try {
      await setDoc(newRef, {
        title,
        tag,
        description,
        priceNaira: Math.round(priceNaira),
        isActive: specialActive,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSpecialTitle('');
      setSpecialDesc('');
      setSpecialPrice('900');
      setSpecialFeedback('Seasonal special published.');
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) {
        setSpecialFeedback('Cannot publish special right now (offline). Check your connection and try again.');
        return;
      }
      handleFirestoreError(error, OperationType.CREATE, `specials/${newRef.id}`);
    } finally {
      setSavingSpecial(false);
    }
  };

  const handleToggleSpecialActive = async (item: SeasonalSpecial) => {
    if (!hasVendorAccess || !user || !isOwnerUser) return;
    try {
      await updateDoc(doc(db, 'specials', item.id), {
        isActive: !item.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) return;
      handleFirestoreError(error, OperationType.UPDATE, `specials/${item.id}`);
    }
  };

  const handleDeleteSpecial = async (item: SeasonalSpecial) => {
    if (!hasVendorAccess || !user || !isOwnerUser) return;
    try {
      await deleteDoc(doc(db, 'specials', item.id));
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) return;
      handleFirestoreError(error, OperationType.DELETE, `specials/${item.id}`);
    }
  };

  const handlePublishAllDefaultDailySpecials = async () => {
    if (!user || !isOwnerUser) {
      setDailyFeedback('Connect live cloud sync above to publish Today’s Specials.');
      return;
    }
    setSavingDailySpecial(true);
    setDailyFeedback('');
    try {
      const batch = writeBatch(db);
      DEFAULT_DAILY_SPECIALS.forEach((preset) => {
        const ref = doc(db, 'dailySpecials', preset.id);
        batch.set(ref, {
          ...preset,
          ownerUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      setDailyFeedback('All 7 weekday specials saved to Firestore dailySpecials.');
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) {
        setDailyFeedback('Cannot publish weekday specials right now (offline). Check your connection and try again.');
        return;
      }
      handleFirestoreError(error, OperationType.WRITE, 'dailySpecials');
    } finally {
      setSavingDailySpecial(false);
    }
  };

  const handleSaveDailySpecial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isOwnerUser) {
      setDailyFeedback('Connect live cloud sync above to save Today’s Specials.');
      return;
    }
    setDailyFeedback('');

    const slug = WEEKDAY_SLUGS[dailyDayIndex];
    const dayLabel = WEEKDAY_LABELS[dailyDayIndex];
    const title = dailyTitle.trim().slice(0, 80);
    const subtitle = dailySubtitle.trim().slice(0, 140);
    const badge = dailyBadge.trim().slice(0, 40) || `${dayLabel} Special`;
    const description = dailyDesc.trim().slice(0, 240);
    const priceNaira = Number(dailyPrice);
    const originalPriceNaira = Math.max(0, Math.round(Number(dailyOriginalPrice) || 0));
    const imageUrl = dailyImageUrl.trim().slice(0, 300);

    if (title.length < 2) {
      setDailyFeedback('Special title must be at least 2 characters.');
      return;
    }
    if (description.length < 4) {
      setDailyFeedback('Description must be at least 4 characters.');
      return;
    }
    if (!Number.isFinite(priceNaira) || priceNaira < 50 || priceNaira > 200000) {
      setDailyFeedback('Price must be between ₦50 and ₦200,000.');
      return;
    }

    setSavingDailySpecial(true);
    const docRef = doc(db, 'dailySpecials', slug);
    try {
      const alreadyExists = dailySpecials.some((d) => d.id === slug);
      if (!alreadyExists) {
        await setDoc(docRef, {
          id: slug,
          dayOfWeek: dailyDayIndex,
          dayLabel,
          title,
          subtitle,
          description,
          badge,
          priceNaira: Math.round(priceNaira),
          originalPriceNaira: Math.min(200000, originalPriceNaira),
          imageUrl,
          isActive: dailyActive,
          ownerUid: user.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(docRef, {
          dayOfWeek: dailyDayIndex,
          dayLabel,
          title,
          subtitle,
          description,
          badge,
          priceNaira: Math.round(priceNaira),
          originalPriceNaira: Math.min(200000, originalPriceNaira),
          imageUrl,
          isActive: dailyActive,
          updatedAt: serverTimestamp(),
        });
      }
      setDailyFeedback(`${dayLabel}'s Today's Special saved to Firestore.`);
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) {
        setDailyFeedback('Cannot save Today’s Special right now (offline). Check your connection and try again.');
        return;
      }
      handleFirestoreError(error, OperationType.WRITE, `dailySpecials/${slug}`);
    } finally {
      setSavingDailySpecial(false);
    }
  };

  const handleToggleDailySpecialActive = async (item: DailySpecial) => {
    if (!hasVendorAccess || !user || !isOwnerUser) return;
    try {
      await updateDoc(doc(db, 'dailySpecials', item.id), {
        isActive: !item.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) return;
      handleFirestoreError(error, OperationType.UPDATE, `dailySpecials/${item.id}`);
    }
  };

  const handleCreateVendorMenu = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isOwnerUser) {
      setMenuFormFeedback('Connect live cloud sync above to add custom menus.');
      return;
    }
    setMenuFormFeedback('');

    const title = newMenuTitle.trim().slice(0, 80);
    const subtitle = newMenuSubtitle.trim().slice(0, 160);
    const sortOrder = Math.min(1000, Math.max(0, Math.round(Number(newMenuSortOrder) || 0)));

    if (title.length < 2) {
      setMenuFormFeedback('Menu title must be at least 2 characters.');
      return;
    }

    setSavingMenu(true);
    const newRef = doc(collection(db, 'vendorMenus'));
    try {
      await setDoc(newRef, {
        id: newRef.id,
        title,
        subtitle,
        isActive: newMenuActive,
        sortOrder,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setNewMenuTitle('');
      setNewMenuSubtitle('');
      setNewMenuSortOrder(String(Math.min(1000, (vendorMenus.length + 1) * 10)));
      setSelectedMenuId(newRef.id);
      setMenuFormFeedback(`Menu "${title}" created! Now add dishes below.`);
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) {
        setMenuFormFeedback('Cannot create custom menu right now (offline). Check your connection and try again.');
        return;
      }
      handleFirestoreError(error, OperationType.CREATE, `vendorMenus/${newRef.id}`);
    } finally {
      setSavingMenu(false);
    }
  };

  const handleToggleVendorMenuActive = async (menu: VendorMenu) => {
    if (!hasVendorAccess || !user || !isOwnerUser) return;
    try {
      await updateDoc(doc(db, 'vendorMenus', menu.id), {
        isActive: !menu.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) return;
      handleFirestoreError(error, OperationType.UPDATE, `vendorMenus/${menu.id}`);
    }
  };

  const handleDeleteVendorMenu = async (menu: VendorMenu) => {
    if (!hasVendorAccess || !user || !isOwnerUser) return;
    try {
      const batch = writeBatch(db);
      vendorMenuItems
        .filter((item) => item.menuId === menu.id)
        .forEach((item) => {
          batch.delete(doc(db, 'vendorMenuItems', item.id));
        });
      batch.delete(doc(db, 'vendorMenus', menu.id));
      await batch.commit();
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) return;
      handleFirestoreError(error, OperationType.DELETE, `vendorMenus/${menu.id}`);
    }
  };

  const handleCreateVendorMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !isOwnerUser) {
      setItemFormFeedback('Connect live cloud sync above to add custom dishes.');
      return;
    }
    setItemFormFeedback('');

    if (!selectedMenuId) {
      setItemFormFeedback('Create or select a custom menu first.');
      return;
    }
    const name = newItemName.trim().slice(0, 100);
    const portionLabel = newItemPortion.trim().slice(0, 40);
    const description = newItemDesc.trim().slice(0, 200);
    const priceNaira = Number(newItemPrice);

    if (name.length < 2) {
      setItemFormFeedback('Dish name must be at least 2 characters.');
      return;
    }
    if (!Number.isFinite(priceNaira) || priceNaira < 50 || priceNaira > 200000) {
      setItemFormFeedback('Price must be between ₦50 and ₦200,000.');
      return;
    }

    setSavingMenuItem(true);
    const newRef = doc(collection(db, 'vendorMenuItems'));
    try {
      await setDoc(newRef, {
        id: newRef.id,
        menuId: selectedMenuId,
        name,
        description,
        portionLabel,
        priceNaira: Math.round(priceNaira),
        isActive: newItemActive,
        ownerUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setNewItemName('');
      setNewItemPortion('');
      setNewItemDesc('');
      setNewItemPrice('1500');
      setItemFormFeedback(`"${name}" added to menu.`);
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) {
        setItemFormFeedback('Cannot add dish right now (offline). Check your connection and try again.');
        return;
      }
      handleFirestoreError(
        error,
        OperationType.CREATE,
        `vendorMenuItems/${newRef.id}`
      );
    } finally {
      setSavingMenuItem(false);
    }
  };

  const handleToggleVendorMenuItemActive = async (item: VendorMenuItem) => {
    if (!hasVendorAccess || !user || !isOwnerUser) return;
    try {
      await updateDoc(doc(db, 'vendorMenuItems', item.id), {
        isActive: !item.isActive,
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) return;
      handleFirestoreError(error, OperationType.UPDATE, `vendorMenuItems/${item.id}`);
    }
  };

  const handleDeleteVendorMenuItem = async (item: VendorMenuItem) => {
    if (!hasVendorAccess || !user || !isOwnerUser) return;
    try {
      await deleteDoc(doc(db, 'vendorMenuItems', item.id));
    } catch (error) {
      if (isTransientFirestoreUnavailable(error)) return;
      handleFirestoreError(error, OperationType.DELETE, `vendorMenuItems/${item.id}`);
    }
  };

  const metrics = useMemo(() => {
    const pending = orders.filter((o) => o.status === 'pending_transfer').length;
    const cooking = orders.filter(
      (o) => o.status === 'confirmed' || o.status === 'cooking'
    ).length;
    const ready = orders.filter((o) => o.status === 'ready').length;
    const verifiedRevenue = orders
      .filter((o) => o.status !== 'pending_transfer' && o.status !== 'cancelled')
      .reduce((sum, o) => sum + (o.totalAmountNaira || 0), 0);
    return { pending, cooking, ready, verifiedRevenue };
  }, [orders]);

  const trafficAnalytics = useMemo(() => {
    const nonOrderingVisitsByDay = new Map<string, number>();
    const convertedVisitsByDay = new Map<string, number>();
    const ordersByDay = new Map<string, number>();

    siteVisits.forEach((visit) => {
      const key = visit.dateKey;
      if (!key) return;
      if (visit.hasOrdered) {
        convertedVisitsByDay.set(key, (convertedVisitsByDay.get(key) || 0) + 1);
      } else {
        nonOrderingVisitsByDay.set(
          key,
          (nonOrderingVisitsByDay.get(key) || 0) + 1
        );
      }
    });

    rawOrders.forEach((order) => {
      if (order.status === 'cancelled') return;
      const sec = (order.createdAt as { seconds?: number } | undefined)?.seconds;
      if (!sec) return;
      const dateKey = getLocalDateKey(new Date(sec * 1000));
      ordersByDay.set(dateKey, (ordersByDay.get(dateKey) || 0) + 1);
    });

    const today = new Date();
    const series: DailyTrafficPoint[] = [];
    let totalVisitors = 0;
    let totalCustomers = 0;

    for (let i = analyticsDays - 1; i >= 0; i--) {
      const d = new Date(today);
      d.setDate(d.getDate() - i);
      const dateKey = getLocalDateKey(d);
      const visitors = nonOrderingVisitsByDay.get(dateKey) || 0;
      const customers = Math.max(
        ordersByDay.get(dateKey) || 0,
        convertedVisitsByDay.get(dateKey) || 0
      );
      const totalDay = visitors + customers;
      const conversionRate =
        totalDay > 0 ? Number(((customers / totalDay) * 100).toFixed(1)) : 0;

      totalVisitors += visitors;
      totalCustomers += customers;

      series.push({
        dateKey,
        label:
          i === 0
            ? 'Today'
            : d.toLocaleDateString('en-NG', { month: 'short', day: 'numeric' }),
        visitors,
        customers,
        conversionRate,
      });
    }

    const totalTraffic = totalVisitors + totalCustomers;
    const overallConversionRate =
      totalTraffic > 0
        ? ((totalCustomers / totalTraffic) * 100).toFixed(1)
        : '0.0';
    const todayStats = series[series.length - 1] || {
      visitors: 0,
      customers: 0,
      conversionRate: 0,
    };

    return {
      series,
      totalVisitors,
      totalCustomers,
      overallConversionRate,
      todayVisitors: todayStats.visitors,
      todayCustomers: todayStats.customers,
    };
  }, [siteVisits, rawOrders, analyticsDays]);

  const filteredOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return orders.filter((order) => {
      if (statusFilter === 'pending_transfer' && order.status !== 'pending_transfer') {
        return false;
      }
      if (
        statusFilter === 'cooking' &&
        order.status !== 'confirmed' &&
        order.status !== 'cooking'
      ) {
        return false;
      }
      if (statusFilter === 'ready' && order.status !== 'ready') {
        return false;
      }
      if (
        statusFilter === 'history' &&
        order.status !== 'completed' &&
        order.status !== 'cancelled'
      ) {
        return false;
      }

      if (!q) return true;
      return (
        order.orderCode.toLowerCase().includes(q) ||
        (order.customerName || '').toLowerCase().includes(q) ||
        (order.transferSenderName || '').toLowerCase().includes(q) ||
        order.campusSpot.toLowerCase().includes(q)
      );
    });
  }, [orders, statusFilter, searchTerm]);

  // --- Stand Owner Access Gate ---
  if (vendorStatusLoading || (!vendorApiAvailable && !authReady)) {
    return (
      <main className="max-w-[900px] mx-auto px-4 sm:px-6 py-16">
        <div className="pop-card p-6 text-sm font-medium text-[#52525B] inline-block">
          Checking stand dashboard access...
        </div>
      </main>
    );
  }

  if (!hasVendorAccess) {
    return (
      <main className="max-w-[560px] mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <div className="pop-card bg-white p-6 sm:p-8">
          {vendorApiAvailable && !vendorPinConfigured ? (
            <>
              <h1 className="font-display text-2xl font-bold uppercase tracking-tight text-[#18181B] mb-2">
                Set Vendor PIN
              </h1>
              <p className="text-sm text-[#52525B] mb-5">
                Enter your phone number and choose a 4 to 8 number PIN.
              </p>

              <form onSubmit={handleVendorBootstrapPin} className="space-y-4">
                <div>
                  <label
                    htmlFor="vendor-claim-phone"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Phone Number
                  </label>
                  <input
                    id="vendor-claim-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    value={vendorPhoneInput}
                    onChange={(e) => setVendorPhoneInput(e.target.value)}
                    placeholder="Enter phone number"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vendor-claim-pin"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Choose PIN (4–8 numbers)
                  </label>
                  <div className="relative">
                    <input
                      id="vendor-claim-pin"
                      type={showLoginPin ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="[0-9]{4,8}"
                      minLength={4}
                      maxLength={8}
                      required
                      value={vendorPinInput}
                      onChange={(e) =>
                        setVendorPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))
                      }
                      placeholder="Enter 4–8 number PIN"
                      className="w-full px-3.5 py-2.5 pr-11 text-sm font-mono tracking-widest bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPin((prev) => !prev)}
                      aria-label={showLoginPin ? 'Hide PIN' : 'Show PIN'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#52525B] hover:text-[#18181B] cursor-pointer"
                    >
                      {showLoginPin ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="vendor-claim-pin-confirm"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Enter PIN Again
                  </label>
                  <input
                    id="vendor-claim-pin-confirm"
                    type={showLoginPin ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]{4,8}"
                    minLength={4}
                    maxLength={8}
                    required
                    value={vendorPinConfirmInput}
                    onChange={(e) =>
                      setVendorPinConfirmInput(e.target.value.replace(/\D/g, '').slice(0, 8))
                    }
                    placeholder="Re-enter PIN"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                {vendorAuthError && (
                  <p className="text-xs text-[#EA580C] bg-[#FEF2F2] border border-[#EA580C]/30 px-3.5 py-2.5 rounded-lg">
                    {vendorAuthError}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={vendorSubmitting}
                    className="pop-btn inline-flex items-center gap-2 min-h-[44px] px-5 py-3 text-sm font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] disabled:opacity-50 rounded-xl cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                    {vendorSubmitting ? 'Saving...' : 'Save PIN & Sign In'}
                  </button>
                  <button
                    type="button"
                    onClick={onBackToStand}
                    className="px-4 py-3 text-sm font-semibold text-[#52525B] hover:text-[#047857] cursor-pointer"
                  >
                    Back to Home
                  </button>
                </div>
              </form>
            </>
          ) : (
            <>
              <h1 className="font-display text-2xl font-bold uppercase tracking-tight text-[#18181B] mb-2">
                Vendor Sign In
              </h1>
              <p className="text-sm text-[#52525B] mb-5">
                Enter your phone number and PIN to open the kitchen dashboard.
              </p>

              <form onSubmit={handleVendorPinLogin} className="space-y-4">
                <div>
                  <label
                    htmlFor="vendor-login-phone"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Phone Number
                  </label>
                  <input
                    id="vendor-login-phone"
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    required
                    value={vendorPhoneInput}
                    onChange={(e) => setVendorPhoneInput(e.target.value)}
                    placeholder="Enter phone number"
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vendor-login-pin"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    PIN
                  </label>
                  <div className="relative">
                    <input
                      id="vendor-login-pin"
                      type={showLoginPin ? 'text' : 'password'}
                      inputMode="numeric"
                      pattern="[0-9]{4,8}"
                      minLength={4}
                      maxLength={8}
                      required
                      value={vendorPinInput}
                      onChange={(e) =>
                        setVendorPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))
                      }
                      placeholder="Enter PIN"
                      className="w-full px-3.5 py-2.5 pr-11 text-sm font-mono tracking-widest bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowLoginPin((prev) => !prev)}
                      aria-label={showLoginPin ? 'Hide PIN' : 'Show PIN'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#52525B] hover:text-[#18181B] cursor-pointer"
                    >
                      {showLoginPin ? (
                        <EyeOff className="w-4 h-4" aria-hidden="true" />
                      ) : (
                        <Eye className="w-4 h-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                {vendorAuthError && (
                  <p className="text-xs text-[#EA580C] bg-[#FEF2F2] border border-[#EA580C]/30 px-3.5 py-2.5 rounded-lg">
                    {vendorAuthError}
                  </p>
                )}

                {!vendorApiAvailable && (
                  <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 space-y-2.5">
                    <p className="text-xs font-semibold text-[#18181B]">
                      {user && !isOwnerUser
                        ? `You signed in with ${user.email || 'a different Google account'}, which is not the shop owner for this site. Please switch to the shop owner's Google account.`
                        : 'Phone and PIN cannot connect on this site right now because it is running without a login server. Tap below to sign in with the shop owner’s Google account.'}
                    </p>
                    {authError && (
                      <p className="text-xs text-[#EA580C]">{authError}</p>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleConnectCloudSync()}
                        className="inline-flex items-center gap-2 min-h-[40px] px-4 py-2 text-xs font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] rounded-lg cursor-pointer"
                      >
                        <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                        {user && !isOwnerUser
                          ? 'Switch Owner Google'
                          : 'Sign In with Owner Google'}
                      </button>
                      {user && (
                        <button
                          type="button"
                          onClick={() => void handleDisconnectCloudSync()}
                          className="px-3 py-2 text-xs font-semibold text-[#52525B] bg-white border border-[#DCE4DF] hover:text-[#18181B] rounded-lg cursor-pointer"
                        >
                          Sign Out
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void checkVendorAuthStatus()}
                        className="px-3 py-2 text-xs font-semibold text-[#047857] hover:underline cursor-pointer"
                      >
                        Try Phone &amp; PIN Again
                      </button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={vendorSubmitting}
                    className="pop-btn inline-flex items-center gap-2 min-h-[44px] px-5 py-3 text-sm font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] disabled:opacity-50 rounded-xl cursor-pointer"
                  >
                    <KeyRound className="w-4 h-4" aria-hidden="true" />
                    {vendorSubmitting ? 'Signing In...' : 'Sign In'}
                  </button>
                  <button
                    type="button"
                    onClick={onBackToStand}
                    className="px-4 py-3 text-sm font-semibold text-[#52525B] hover:text-[#047857] cursor-pointer"
                  >
                    Back to Home
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-8 pb-16 sm:py-10">
      {/* Header Bar */}
      <div className="flex flex-col gap-4 p-4 sm:p-6 mb-8 rounded-2xl bg-white/90 backdrop-blur-md border border-white shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold uppercase text-[#18181B] tracking-tight">
              {standConfig.standName} — Dashboard
            </h1>
          </div>

          <button
            type="button"
            onClick={() => void handleLockVendorDashboard()}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-semibold text-[#52525B] hover:text-[#18181B] bg-white border border-[#DCE4DF] rounded-xl self-start sm:self-center cursor-pointer"
          >
            <Lock className="w-4 h-4" aria-hidden="true" />
            Lock Dashboard
          </button>
        </div>

        {authReady && !isOwnerUser && (
          <div className="p-4 rounded-xl bg-[#FFFBEB] border border-[#F59E0B]/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-[#18181B]">
                {user
                  ? 'Wrong Google Account'
                  : 'Connect Shop Owner Google Account'}
              </p>
              <p className="text-xs text-[#52525B] mt-0.5">
                {user
                  ? 'This Google account does not match the shop owner for this site. Please switch to the shop owner’s Google account.'
                  : 'Your phone number and PIN worked! Sign in with the shop owner’s Google account once here so live orders and menu updates can show up.'}
              </p>
              {authError && (
                <p className="text-xs text-[#EA580C] mt-1">{authError}</p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {user && (
                <button
                  type="button"
                  onClick={() => void handleDisconnectCloudSync()}
                  className="px-3.5 py-2 text-xs font-semibold text-[#52525B] bg-white border border-[#DCE4DF] rounded-lg cursor-pointer"
                >
                  Sign Out
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleConnectCloudSync()}
                className="pop-btn px-4 py-2 min-h-[40px] text-xs font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] rounded-lg cursor-pointer"
              >
                {user ? 'Switch Google Account' : 'Connect Google Account'}
              </button>
            </div>
          </div>
        )}

        <div className="flex max-w-full overflow-x-auto sm:flex-wrap items-center gap-1.5 p-1.5 bg-[#ECFDF5] rounded-xl border border-[#A7F3D0] self-start">
          <button
            type="button"
            onClick={() => setActiveTab('queue')}
            className={`px-3.5 py-2 text-xs sm:text-sm font-display font-bold uppercase tracking-wide rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'queue'
                ? 'bg-[#047857] text-white shadow-sm'
                : 'text-[#18181B] hover:bg-white'
            }`}
          >
            Live Queue ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('analytics')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-display font-bold uppercase tracking-wide rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'analytics'
                ? 'bg-[#047857] text-white shadow-sm'
                : 'text-[#18181B] hover:bg-white'
            }`}
          >
            <BarChart3
              className={`w-4 h-4 ${activeTab === 'analytics' ? 'text-white' : 'text-[#EA580C]'}`}
              aria-hidden="true"
            />
            Analytics
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('menus')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-display font-bold uppercase tracking-wide rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'menus'
                ? 'bg-[#047857] text-white shadow-sm'
                : 'text-[#18181B] hover:bg-white'
            }`}
          >
            <UtensilsCrossed
              className={`w-4 h-4 ${activeTab === 'menus' ? 'text-white' : 'text-[#059669]'}`}
              aria-hidden="true"
            />
            Add Menus ({vendorMenus.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('specials')}
            className={`px-3.5 py-2 text-xs sm:text-sm font-display font-bold uppercase tracking-wide rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'specials'
                ? 'bg-[#047857] text-white shadow-sm'
                : 'text-[#18181B] hover:bg-white'
            }`}
          >
            Seasonal Specials ({specials.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('reviews')}
            className={`px-3.5 py-2 text-xs sm:text-sm font-display font-bold uppercase tracking-wide rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'reviews'
                ? 'bg-[#047857] text-white shadow-sm'
                : 'text-[#18181B] hover:bg-white'
            }`}
          >
            Reviews ({ratings.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`px-3.5 py-2 text-xs sm:text-sm font-display font-bold uppercase tracking-wide rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-[#047857] text-white shadow-sm'
                : 'text-[#18181B] hover:bg-white'
            }`}
          >
            Settings &amp; PIN
          </button>
        </div>
      </div>

      {/* 4-Column Tabular KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 pop-card bg-white divide-y sm:divide-y-0 sm:divide-x divide-[#DCE4DF] mb-8">
        <div className="p-5">
          <p className="text-sm text-[#52525B] mb-1">Pending Transfer Check</p>
          <p className="font-mono text-3xl font-bold text-[#EA580C] tabular-nums">
            {metrics.pending}
          </p>
        </div>
        <div className="p-5">
          <p className="text-sm text-[#52525B] mb-1">Cooking Now</p>
          <p className="font-mono text-3xl font-bold text-[#047857] tabular-nums">
            {metrics.cooking}
          </p>
        </div>
        <div className="p-5">
          <p className="text-sm text-[#52525B] mb-1">Ready for Pickup / Drop</p>
          <p className="font-mono text-3xl font-bold text-[#059669] tabular-nums">
            {metrics.ready}
          </p>
        </div>
        <div className="p-5">
          <p className="text-sm text-[#52525B] mb-1">Confirmed Transfer Total</p>
          <p className="font-mono text-3xl font-bold text-[#18181B] tabular-nums">
            {formatNaira(metrics.verifiedRevenue)}
          </p>
        </div>
      </div>

      {activeTab === 'queue' ? (
        <section>
          {/* Filter & Search Bar */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-[#ECFDF5] rounded-xl border border-[#A7F3D0]">
              {(
                [
                  ['all', 'All Orders'],
                  ['pending_transfer', 'Pending Transfer'],
                  ['cooking', 'Cooking'],
                  ['ready', 'Ready'],
                  ['history', 'Saved History'],
                ] as [StatusFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStatusFilter(key)}
                  className={`px-3 py-1.5 text-xs font-display font-bold uppercase tracking-wide rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                    statusFilter === key
                      ? 'bg-[#047857] text-white shadow-sm'
                      : 'text-[#18181B] hover:bg-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search
                className="w-4 h-4 text-[#52525B] absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search code, sender, hall..."
                className="w-full pl-9 pr-3.5 py-2 text-sm bg-white border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857]"
              />
            </div>
          </div>

          {ordersLoading ? (
            <div className="py-12 text-center text-sm text-[#52525B]">
              Listening for live campus orders...
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="pop-card bg-white p-10 text-center">
              <h2 className="font-display text-lg font-bold uppercase text-[#18181B] mb-1">
                No matching orders in this view
              </h2>
              <p className="text-sm text-[#52525B]">
                New student bookings and transfer claims appear here automatically in real time.
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              {filteredOrders.map((order) => {
                const isBusy = updatingOrderId === order.orderCode;
                const statusLabel: Record<OrderStatusValue, string> = {
                  pending_transfer: 'Pending Transfer',
                  confirmed: 'Transfer Confirmed',
                  cooking: 'Cooking',
                  ready: 'Ready',
                  completed: 'Completed',
                  cancelled: 'Cancelled',
                };

                return (
                  <article
                    key={order.orderCode}
                    className="pop-card bg-white p-5 sm:p-6"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4 pb-4 border-b border-[#DCE4DF]">
                      <div>
                        <p className="text-xs text-[#52525B] mb-1">
                          <span className="font-mono font-bold text-[#047857]">
                            {order.orderCode}
                          </span>{' '}
                          · {statusLabel[order.status]} · {order.pickupWindow}
                        </p>
                        <h3 className="font-display text-lg font-bold text-[#18181B]">
                          {order.customerName} ·{' '}
                          <span className="font-mono text-sm font-medium text-[#52525B]">
                            {order.customerPhone}
                          </span>
                        </h3>
                        <p className="text-sm text-[#52525B] mt-0.5">
                          {order.fulfillmentType === 'pickup'
                            ? 'Carryout · Indomie Stand Pickup'
                            : 'Campus Delivery'}{' '}
                          — {order.campusSpot}
                        </p>
                      </div>

                      <div className="lg:text-right">
                        <p className="font-mono text-xl font-bold text-[#18181B] tabular-nums">
                          {formatNaira(order.totalAmountNaira)}
                        </p>
                        <p className="text-xs text-[#52525B] mt-0.5">
                          Sender Alert Name:{' '}
                          <strong className="text-[#18181B]">
                            {order.transferSenderName}
                          </strong>
                        </p>
                      </div>
                    </div>

                    <div className="py-4 space-y-2">
                      {order.itemsSummary.map((line, i) => (
                        <p key={i} className="text-sm text-[#18181B]">
                          • {line}
                        </p>
                      ))}
                      {order.transferNote && (
                        <p className="text-xs font-semibold text-[#047857] pt-1">
                          Student Note: {order.transferNote}
                        </p>
                      )}
                      {ratingsByCode[order.orderCode] && (
                        <div className="mt-2 p-3 rounded-xl bg-[#F4F7F5] border border-[#DCE4DF]">
                          <div className="flex items-center gap-1.5 mb-1">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <Star
                                key={star}
                                className={`w-3.5 h-3.5 ${
                                  star <= ratingsByCode[order.orderCode].rating
                                    ? 'text-amber-500 fill-amber-500'
                                    : 'text-[#D1D5DB]'
                                }`}
                                aria-hidden="true"
                              />
                            ))}
                            <span className="font-mono text-xs font-bold text-[#18181B] ml-1">
                              {ratingsByCode[order.orderCode].rating}/5 Student Rating
                            </span>
                          </div>
                          {ratingsByCode[order.orderCode].comment && (
                            <p className="text-xs text-[#52525B] italic">
                              &ldquo;{ratingsByCode[order.orderCode].comment}&rdquo;
                            </p>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="pt-4 border-t border-[#DCE4DF] flex flex-wrap items-center gap-2.5">
                      {order.status === 'pending_transfer' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleTransitionStatus(order, 'cooking')}
                          className="pop-btn px-4 py-2 text-xs font-display font-bold uppercase tracking-wider text-white bg-[#EA580C] hover:bg-[#D9480F] rounded-lg cursor-pointer"
                        >
                          Confirm Transfer &amp; Start Cooking
                        </button>
                      )}

                      {(order.status === 'confirmed' || order.status === 'cooking') && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleTransitionStatus(order, 'ready')}
                          className="pop-btn px-4 py-2 text-xs font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] rounded-lg cursor-pointer"
                        >
                          Mark Ready for Pickup / Drop
                        </button>
                      )}

                      {order.status === 'ready' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleTransitionStatus(order, 'completed')}
                          className="pop-btn px-4 py-2 text-xs font-display font-bold uppercase tracking-wider text-white bg-[#059669] hover:bg-[#047857] rounded-lg cursor-pointer"
                        >
                          Complete Order
                        </button>
                      )}

                      {order.status !== 'completed' && order.status !== 'cancelled' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => handleTransitionStatus(order, 'cancelled')}
                          className="px-3.5 py-2 text-xs font-medium text-[#52525B] hover:text-[#EA580C] border border-[#DCE4DF] rounded-lg cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : activeTab === 'analytics' ? (
        <section className="space-y-6">
          {/* Analytics Top Header & Range Selector */}
          <div className="pop-card bg-white p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 mb-6 border-b border-[#DCE4DF]">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#EA580C] mb-1 flex items-center gap-1.5">
                  <Users className="w-4 h-4" aria-hidden="true" />
                  Website Conversion Analytics
                </p>
                <h2 className="font-display text-2xl font-bold uppercase text-[#18181B]">
                  Visitors vs. Ordering Customers
                </h2>
                <p className="text-sm text-[#52525B] mt-1">
                  <strong className="text-[#047857]">Visitors</strong> browse the website without placing an order;{' '}
                  <strong className="text-[#059669]">Customers</strong> complete an order booking.
                </p>
              </div>

              <div className="inline-flex p-1 bg-[#ECFDF5] rounded-xl border border-[#A7F3D0] self-start">
                {([7, 14, 30] as AnalyticsWindowDays[]).map((days) => (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setAnalyticsDays(days)}
                    className={`px-3.5 py-1.5 text-sm font-display font-bold rounded-lg transition-colors cursor-pointer ${
                      analyticsDays === days
                        ? 'bg-[#047857] text-white shadow-sm'
                        : 'text-[#18181B] hover:bg-white'
                    }`}
                  >
                    {days}D
                  </button>
                ))}
              </div>
            </div>

            {/* 4 Analytics KPI Summary Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
              <div className="p-4 rounded-xl bg-[#F4F7F5] border border-[#DCE4DF]">
                <p className="text-sm text-[#52525B] mb-1">
                  Visitors (Browse Only · {analyticsDays}D)
                </p>
                <p className="font-mono text-2xl font-bold text-[#047857] tabular-nums">
                  {trafficAnalytics.totalVisitors}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#F4F7F5] border border-[#DCE4DF]">
                <p className="text-sm text-[#52525B] mb-1">
                  Customers (Ordered · {analyticsDays}D)
                </p>
                <p className="font-mono text-2xl font-bold text-[#059669] tabular-nums">
                  {trafficAnalytics.totalCustomers}
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#F4F7F5] border border-[#DCE4DF]">
                <p className="text-sm text-[#52525B] mb-1">Conversion Rate</p>
                <p className="font-mono text-2xl font-bold text-[#EA580C] tabular-nums">
                  {trafficAnalytics.overallConversionRate}%
                </p>
              </div>
              <div className="p-4 rounded-xl bg-[#F4F7F5] border border-[#DCE4DF]">
                <p className="text-sm text-[#52525B] mb-1">Today (Visitors / Customers)</p>
                <p className="font-mono text-2xl font-bold text-[#18181B] tabular-nums">
                  {trafficAnalytics.todayVisitors} / {trafficAnalytics.todayCustomers}
                </p>
              </div>
            </div>

            {/* Customers vs Visitors Grouped Bar Chart */}
            <div className="h-72 sm:h-80 w-full min-w-0">
              <ResponsiveContainer width="100%" height="100%" debounce={50}>
                <BarChart
                  data={trafficAnalytics.series}
                  margin={ANALYTICS_CHART_MARGIN}
                >
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#DCE4DF" />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#52525B', fontSize: 12 }}
                    axisLine={{ stroke: '#DCE4DF' }}
                    tickLine={false}
                    minTickGap={16}
                  />
                  <YAxis
                    allowDecimals={false}
                    tick={{ fill: '#52525B', fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#F4F7F5' }}
                    content={({ active, payload }) => {
                      if (!active || !payload || payload.length === 0) return null;
                      const pt = payload[0].payload as DailyTrafficPoint;
                      return (
                        <div className="bg-white border-2 border-[#047857] rounded-xl px-4 py-3 shadow-md text-sm space-y-1">
                          <p className="font-display font-bold text-[#18181B]">
                            {pt.label} ({pt.dateKey})
                          </p>
                          <p className="text-[#52525B]">
                            Visitors (Browsed Only):{' '}
                            <strong className="font-mono text-[#047857] tabular-nums">
                              {pt.visitors}
                            </strong>
                          </p>
                          <p className="text-[#52525B]">
                            Customers (Ordered):{' '}
                            <strong className="font-mono text-[#059669] tabular-nums">
                              {pt.customers}
                            </strong>
                          </p>
                          <p className="text-[#52525B]">
                            Conversion Rate:{' '}
                            <strong className="font-mono text-[#EA580C] tabular-nums">
                              {pt.conversionRate}%
                            </strong>
                          </p>
                        </div>
                      );
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '13px', paddingTop: '8px' }} />
                  <Bar
                    dataKey="visitors"
                    name="Visitors (Browsed Only)"
                    fill="#047857"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={28}
                  />
                  <Bar
                    dataKey="customers"
                    name="Customers (Ordered)"
                    fill="#059669"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={28}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Daily Visitors vs Customers Breakdown Table */}
          <div className="pop-card bg-white p-6">
            <h3 className="font-display text-lg font-bold uppercase text-[#18181B] mb-4">
              Daily Breakdown ({analyticsDays} Days)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-[#DCE4DF] text-sm font-semibold text-[#52525B]">
                    <th className="py-3 pr-4">Date</th>
                    <th className="py-3 px-3 text-right">Visitors (Browsed Only)</th>
                    <th className="py-3 px-3 text-right">Customers (Ordered)</th>
                    <th className="py-3 pl-3 text-right">Conversion Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#DCE4DF]">
                  {[...trafficAnalytics.series].reverse().map((row) => (
                    <tr key={row.dateKey} className="hover:bg-[#F4F7F5]">
                      <td className="py-3 pr-4 font-medium text-[#18181B]">
                        {row.label}{' '}
                        <span className="font-mono text-xs text-[#6B7280] ml-1">
                          ({row.dateKey})
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-[#047857] tabular-nums">
                        {row.visitors}
                      </td>
                      <td className="py-3 px-3 text-right font-mono font-bold text-[#059669] tabular-nums">
                        {row.customers}
                      </td>
                      <td className="py-3 pl-3 text-right font-mono font-bold text-[#EA580C] tabular-nums">
                        {row.conversionRate}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : activeTab === 'menus' ? (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Left Forms: Create Menu + Add Dish */}
          <div className="lg:col-span-5 space-y-6">
            <div className="pop-card bg-white p-6">
              <div className="flex items-center gap-2 mb-1">
                <UtensilsCrossed className="w-5 h-5 text-[#059669]" aria-hidden="true" />
                <h2 className="font-display text-xl font-bold uppercase text-[#18181B]">
                  1. Create New Menu
                </h2>
              </div>
              <p className="text-sm text-[#52525B] mb-5">
                New menus appear in their own separate Chef&apos;s Custom Menus section without mixing into the 9 built-in menus.
              </p>

              <form onSubmit={handleCreateVendorMenu} className="space-y-4">
                <div>
                  <label
                    htmlFor="vm-title"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Menu Title
                  </label>
                  <input
                    id="vm-title"
                    type="text"
                    required
                    maxLength={80}
                    value={newMenuTitle}
                    onChange={(e) => setNewMenuTitle(e.target.value)}
                    placeholder="e.g. Weekend Pepper Soup & Rice"
                    className="w-full px-3.5 py-2.5 text-base bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="vm-subtitle"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Appetizing Tagline (Optional)
                  </label>
                  <input
                    id="vm-subtitle"
                    type="text"
                    maxLength={160}
                    value={newMenuSubtitle}
                    onChange={(e) => setNewMenuSubtitle(e.target.value)}
                    placeholder="e.g. Piping hot bowls served fresh every Friday & Saturday."
                    className="w-full px-3.5 py-2.5 text-base bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3 items-center">
                  <div>
                    <label
                      htmlFor="vm-order"
                      className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                    >
                      Display Order
                    </label>
                    <input
                      id="vm-order"
                      type="number"
                      min={0}
                      max={1000}
                      value={newMenuSortOrder}
                      onChange={(e) => setNewMenuSortOrder(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-base font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                    />
                  </div>
                  <label className="flex items-center gap-2 text-sm font-medium text-[#18181B] pt-6 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newMenuActive}
                      onChange={(e) => setNewMenuActive(e.target.checked)}
                      className="w-4 h-4 accent-[#047857]"
                    />
                    Publish Live
                  </label>
                </div>

                {menuFormFeedback && (
                  <p className="text-sm font-medium text-[#18181B] bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 rounded-xl">
                    {menuFormFeedback}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={savingMenu}
                  className="pop-btn w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] disabled:opacity-50 rounded-xl cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  {savingMenu ? 'Creating Menu...' : 'Create New Menu'}
                </button>
              </form>
            </div>

            {/* Form 2: Add Dish to Selected Menu */}
            <div className="pop-card bg-white p-6">
              <h2 className="font-display text-xl font-bold uppercase text-[#18181B] mb-1">
                2. Add Dish to Menu
              </h2>
              <p className="text-sm text-[#52525B] mb-5">
                Add dishes and prices inside any menu created above.
              </p>

              <form onSubmit={handleCreateVendorMenuItem} className="space-y-4">
                <div>
                  <label
                    htmlFor="vmi-menu"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Select Target Menu
                  </label>
                  <select
                    id="vmi-menu"
                    value={selectedMenuId}
                    onChange={(e) => setSelectedMenuId(e.target.value)}
                    disabled={vendorMenus.length === 0}
                    className="w-full px-3.5 py-2.5 text-base bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  >
                    {vendorMenus.length === 0 ? (
                      <option value="">Create a menu first</option>
                    ) : (
                      vendorMenus.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title} ({m.isActive ? 'Live' : 'Paused'})
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="vmi-name"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Dish / Pack Name
                  </label>
                  <input
                    id="vmi-name"
                    type="text"
                    required
                    maxLength={100}
                    value={newItemName}
                    onChange={(e) => setNewItemName(e.target.value)}
                    placeholder="e.g. Spicy Goat Meat Pepper Soup"
                    className="w-full px-3.5 py-2.5 text-base bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="vmi-portion"
                      className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                    >
                      Portion Label
                    </label>
                    <input
                      id="vmi-portion"
                      type="text"
                      maxLength={40}
                      value={newItemPortion}
                      onChange={(e) => setNewItemPortion(e.target.value)}
                      placeholder="e.g. Big Bowl"
                      className="w-full px-3.5 py-2.5 text-base bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="vmi-price"
                      className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                    >
                      Price (₦)
                    </label>
                    <input
                      id="vmi-price"
                      type="number"
                      required
                      min={50}
                      max={200000}
                      value={newItemPrice}
                      onChange={(e) => setNewItemPrice(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-base font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                    />
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="vmi-desc"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Sensory Description (Optional)
                  </label>
                  <textarea
                    id="vmi-desc"
                    rows={2}
                    maxLength={200}
                    value={newItemDesc}
                    onChange={(e) => setNewItemDesc(e.target.value)}
                    placeholder="e.g. Tender slow-simmered goat cuts in fragrant scent-leaf broth."
                    className="w-full px-3.5 py-2.5 text-base bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                <label className="flex items-center gap-2 text-sm font-medium text-[#18181B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={newItemActive}
                    onChange={(e) => setNewItemActive(e.target.checked)}
                    className="w-4 h-4 accent-[#047857]"
                  />
                  Available for students to order immediately
                </label>

                {itemFormFeedback && (
                  <p className="text-sm font-medium text-[#18181B] bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 rounded-xl">
                    {itemFormFeedback}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={savingMenuItem || vendorMenus.length === 0}
                  className="pop-btn w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-display font-bold uppercase tracking-wider text-white bg-[#EA580C] hover:bg-[#D9480F] disabled:opacity-50 rounded-xl cursor-pointer"
                >
                  <Plus className="w-4 h-4" aria-hidden="true" />
                  {savingMenuItem ? 'Adding Dish...' : 'Add Dish to Menu'}
                </button>
              </form>
            </div>
          </div>

          {/* Right List: Custom Menus & Dishes */}
          <div className="lg:col-span-7 space-y-5">
            {vendorMenus.length === 0 ? (
              <div className="pop-card bg-white p-10 text-center">
                <h3 className="font-display text-xl font-bold uppercase text-[#18181B] mb-1">
                  No custom menus added yet
                </h3>
                <p className="text-sm text-[#52525B]">
                  Create a menu on the left (e.g. Weekend Specials or Rice Combos) and add dishes so students can browse and order directly.
                </p>
              </div>
            ) : (
              vendorMenus.map((menu) => {
                const items = vendorMenuItems.filter((i) => i.menuId === menu.id);
                return (
                  <article
                    key={menu.id}
                    className="pop-card bg-white p-6 space-y-4"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#DCE4DF]">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-[#047857] mb-0.5">
                          {menu.isActive ? 'Live on Stand & Booking Portal' : 'Paused'} · Order #{menu.sortOrder}
                        </p>
                        <h3 className="font-display text-xl font-bold uppercase text-[#18181B]">
                          {menu.title}
                        </h3>
                        {menu.subtitle && (
                          <p className="text-sm text-[#52525B] mt-0.5">
                            {menu.subtitle}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleVendorMenuActive(menu)}
                          className={`px-3.5 py-2 text-xs font-display font-bold uppercase tracking-wider rounded-lg border transition-colors cursor-pointer ${
                            menu.isActive
                              ? 'bg-[#F4F7F5] text-[#18181B] border-[#DCE4DF] hover:border-[#047857]'
                              : 'bg-[#059669] text-white border-[#059669]'
                          }`}
                        >
                          {menu.isActive ? 'Pause Menu' : 'Publish Live'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteVendorMenu(menu)}
                          aria-label={`Delete menu ${menu.title}`}
                          className="p-2 text-[#52525B] hover:text-[#EA580C] border border-[#DCE4DF] rounded-lg cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {items.length === 0 ? (
                      <p className="text-sm text-[#52525B] py-2">
                        No dishes in this menu yet. Select &ldquo;{menu.title}&rdquo; on the left to add dishes.
                      </p>
                    ) : (
                      <div className="space-y-2.5">
                        {items.map((dish) => (
                          <div
                            key={dish.id}
                            className="p-3.5 rounded-xl bg-[#F4F7F5] border border-[#DCE4DF] flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-baseline gap-2">
                                <span className="font-display text-base font-bold text-[#18181B]">
                                  {dish.name}
                                </span>
                                {dish.portionLabel && (
                                  <span className="text-xs font-semibold text-[#059669]">
                                    ({dish.portionLabel})
                                  </span>
                                )}
                                <span className="font-mono text-sm font-bold text-[#047857] tabular-nums">
                                  {formatNaira(dish.priceNaira)}
                                </span>
                              </div>
                              {dish.description && (
                                <p className="text-sm text-[#52525B] mt-0.5">
                                  {dish.description}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleToggleVendorMenuItemActive(dish)}
                                className={`px-3 py-1.5 text-xs font-display font-bold uppercase rounded-lg border cursor-pointer ${
                                  dish.isActive
                                    ? 'bg-white text-[#18181B] border-[#DCE4DF]'
                                    : 'bg-[#047857] text-white border-[#047857]'
                                }`}
                              >
                                {dish.isActive ? 'Pause Dish' : 'Enable Dish'}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteVendorMenuItem(dish)}
                                aria-label={`Delete ${dish.name}`}
                                className="p-1.5 text-[#52525B] hover:text-[#EA580C] bg-white border border-[#DCE4DF] rounded-lg cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>
      ) : activeTab === 'specials' ? (
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-5 pop-card bg-white p-6">
            <div className="flex items-center gap-2 mb-1">
              <Sparkles className="w-4 h-4 text-[#EA580C]" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold uppercase text-[#18181B]">
                Feature Seasonal Addition
              </h2>
            </div>
            <p className="text-xs text-[#52525B] mb-5">
              Publish limited-time ingredient additions directly to the Landing Page banner and Booking Portal.
            </p>

            <form onSubmit={handleCreateSpecial} className="space-y-4">
              <div>
                <label
                  htmlFor="sp-title"
                  className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                >
                  Ingredient / Special Title
                </label>
                <input
                  id="sp-title"
                  type="text"
                  required
                  maxLength={80}
                  value={specialTitle}
                  onChange={(e) => setSpecialTitle(e.target.value)}
                  placeholder="e.g. Peppered Asun Topper"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label
                    htmlFor="sp-tag"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Tag
                  </label>
                  <input
                    id="sp-tag"
                    type="text"
                    required
                    maxLength={40}
                    value={specialTag}
                    onChange={(e) => setSpecialTag(e.target.value)}
                    placeholder="Limited Batch"
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="sp-price"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Price (₦)
                  </label>
                  <input
                    id="sp-price"
                    type="number"
                    required
                    min={50}
                    max={50000}
                    value={specialPrice}
                    onChange={(e) => setSpecialPrice(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="sp-desc"
                  className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                >
                  Short Description
                </label>
                <textarea
                  id="sp-desc"
                  rows={3}
                  required
                  maxLength={200}
                  value={specialDesc}
                  onChange={(e) => setSpecialDesc(e.target.value)}
                  placeholder="e.g. Slow-grilled goat meat tossed in smoky ata rodo sauce, added hot to any bowl."
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                />
              </div>

              <label className="flex items-center gap-2 text-sm font-medium text-[#18181B] cursor-pointer">
                <input
                  type="checkbox"
                  checked={specialActive}
                  onChange={(e) => setSpecialActive(e.target.checked)}
                  className="w-4 h-4 accent-[#047857]"
                />
                Feature immediately on Landing Page
              </label>

              {specialFeedback && (
                <p className="text-xs font-medium text-[#18181B] bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 rounded-lg">
                  {specialFeedback}
                </p>
              )}

              <button
                type="submit"
                disabled={savingSpecial}
                className="pop-btn w-full inline-flex items-center justify-center gap-2 px-4 py-3 text-sm font-display font-bold uppercase tracking-wider text-white bg-[#EA580C] hover:bg-[#D9480F] disabled:opacity-50 rounded-xl cursor-pointer"
              >
                <Plus className="w-4 h-4" aria-hidden="true" />
                {savingSpecial ? 'Publishing...' : 'Publish Seasonal Special'}
              </button>
            </form>
          </div>

          <div className="lg:col-span-7 space-y-4">
            {specials.length === 0 ? (
              <div className="pop-card bg-white p-10 text-center">
                <h3 className="font-display text-lg font-bold uppercase text-[#18181B] mb-1">
                  No seasonal specials added yet
                </h3>
                <p className="text-sm text-[#52525B]">
                  Use the form on the left to feature limited-time ingredient additions on the stand website.
                </p>
              </div>
            ) : (
              specials.map((item) => (
                <article
                  key={item.id}
                  className="pop-card bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div>
                    <p className="text-xs text-[#52525B] mb-1">
                      <span className="font-bold uppercase tracking-wider text-[#EA580C]">
                        {item.tag}
                      </span>{' '}
                      · {item.isActive ? 'Live on Stand' : 'Paused'}
                    </p>
                    <h3 className="font-display text-base font-bold text-[#18181B]">
                      {item.title}{' '}
                      <span className="font-mono text-sm font-semibold text-[#047857] tabular-nums">
                        +{formatNaira(item.priceNaira)}
                      </span>
                    </h3>
                    <p className="text-xs text-[#52525B] mt-1 leading-relaxed">
                      {item.description}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleToggleSpecialActive(item)}
                      className={`px-3.5 py-2 text-xs font-display font-bold uppercase tracking-wider rounded-lg border transition-colors cursor-pointer ${
                        item.isActive
                          ? 'bg-[#F4F7F5] text-[#18181B] border-[#DCE4DF] hover:border-[#047857]'
                          : 'bg-[#047857] text-white border-[#047857]'
                      }`}
                    >
                      {item.isActive ? 'Pause' : 'Feature Live'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSpecial(item)}
                      aria-label={`Delete ${item.title}`}
                      className="p-2 text-[#52525B] hover:text-[#EA580C] border border-[#DCE4DF] rounded-lg cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </article>
              ))
            )}
          </div>

          {/* 7-Day Rotating Today's Special Manager (Firestore 'dailySpecials') */}
          <div className="lg:col-span-12 pop-card bg-white p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#DCE4DF]">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-[#047857] inline-flex items-center gap-1.5 mb-1">
                  <CalendarDays className="w-4 h-4" aria-hidden="true" />
                  Landing Page Weekly Rotation · Firestore `dailySpecials`
                </p>
                <h2 className="font-display text-xl font-bold uppercase text-[#18181B]">
                  Today&apos;s Special (7-Day Schedule)
                </h2>
                <p className="text-xs text-[#52525B] mt-0.5">
                  Configure the dish that automatically rotates onto the landing page for each day of the week.
                </p>
              </div>

              {dailySpecials.length === 0 && (
                <button
                  type="button"
                  disabled={savingDailySpecial}
                  onClick={() => void handlePublishAllDefaultDailySpecials()}
                  className="pop-btn inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 text-xs font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] disabled:opacity-50 rounded-xl shrink-0 cursor-pointer"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  Save Default 7-Day Rotation to Firestore
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {WEEKDAY_LABELS.map((dayName, idx) => {
                const selected = idx === dailyDayIndex;
                const savedEntry = dailySpecials.find(
                  (d) => d.dayOfWeek === idx || d.id === WEEKDAY_SLUGS[idx]
                );
                return (
                  <button
                    key={dayName}
                    type="button"
                    onClick={() => setDailyDayIndex(idx)}
                    className={`min-h-[44px] px-3.5 py-2 text-xs font-display font-bold uppercase tracking-wide rounded-xl border transition-colors cursor-pointer inline-flex items-center gap-1.5 ${
                      selected
                        ? 'bg-[#047857] text-white border-[#047857]'
                        : 'bg-[#F4F7F5] text-[#18181B] border-[#DCE4DF] hover:border-[#047857]'
                    }`}
                  >
                    <span>{dayName}</span>
                    {savedEntry && (
                      <span
                        className={`w-2 h-2 rounded-full ${
                          savedEntry.isActive ? 'bg-[#059669]' : 'bg-[#9CA3AF]'
                        }`}
                        title={savedEntry.isActive ? 'Saved & Active' : 'Saved & Paused'}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            <form onSubmit={handleSaveDailySpecial} className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="daily-title"
                  className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                >
                  {WEEKDAY_LABELS[dailyDayIndex]} Dish Title
                </label>
                <input
                  id="daily-title"
                  type="text"
                  required
                  maxLength={80}
                  value={dailyTitle}
                  onChange={(e) => setDailyTitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                />
              </div>
              <div>
                <label
                  htmlFor="daily-subtitle"
                  className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                >
                  Included Toppings / Subtitle
                </label>
                <input
                  id="daily-subtitle"
                  type="text"
                  maxLength={140}
                  value={dailySubtitle}
                  onChange={(e) => setDailySubtitle(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label
                    htmlFor="daily-badge"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Badge
                  </label>
                  <input
                    id="daily-badge"
                    type="text"
                    required
                    maxLength={40}
                    value={dailyBadge}
                    onChange={(e) => setDailyBadge(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="daily-price"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Special (₦)
                  </label>
                  <input
                    id="daily-price"
                    type="number"
                    required
                    min={50}
                    max={200000}
                    value={dailyPrice}
                    onChange={(e) => setDailyPrice(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>
                <div>
                  <label
                    htmlFor="daily-orig-price"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Reg. Price (₦)
                  </label>
                  <input
                    id="daily-orig-price"
                    type="number"
                    min={0}
                    max={200000}
                    value={dailyOriginalPrice}
                    onChange={(e) => setDailyOriginalPrice(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="daily-image"
                  className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                >
                  Dish Photo Path
                </label>
                <input
                  id="daily-image"
                  type="text"
                  maxLength={300}
                  value={dailyImageUrl}
                  onChange={(e) => setDailyImageUrl(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="daily-desc"
                  className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                >
                  Description
                </label>
                <textarea
                  id="daily-desc"
                  rows={2}
                  required
                  maxLength={240}
                  value={dailyDesc}
                  onChange={(e) => setDailyDesc(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                />
              </div>

              <div className="md:col-span-2 flex flex-wrap items-center justify-between gap-4">
                <label className="flex items-center gap-2 text-sm font-medium text-[#18181B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={dailyActive}
                    onChange={(e) => setDailyActive(e.target.checked)}
                    className="w-4 h-4 accent-[#047857]"
                  />
                  Active on {WEEKDAY_LABELS[dailyDayIndex]}
                </label>

                <button
                  type="submit"
                  disabled={savingDailySpecial}
                  className="pop-btn inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-display font-bold uppercase tracking-wider text-white bg-[#EA580C] hover:bg-[#D9480F] disabled:opacity-50 rounded-xl cursor-pointer"
                >
                  <Save className="w-4 h-4" aria-hidden="true" />
                  {savingDailySpecial
                    ? 'Saving...'
                    : `Save ${WEEKDAY_LABELS[dailyDayIndex]} Special`}
                </button>
              </div>
            </form>

            {dailyFeedback && (
              <p className="text-xs font-medium text-[#18181B] bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-2 rounded-lg">
                {dailyFeedback}
              </p>
            )}

            {dailySpecials.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
                {dailySpecials.map((entry) => (
                  <div
                    key={entry.id}
                    className="p-3.5 rounded-xl border border-[#DCE4DF] bg-[#F4F7F5] flex flex-col justify-between gap-2"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold uppercase text-[#047857]">
                          {entry.dayLabel}
                        </span>
                        <span className="font-mono text-xs font-bold text-[#EA580C] tabular-nums">
                          {formatNaira(entry.priceNaira)}
                        </span>
                      </div>
                      <p className="font-display text-sm font-bold text-[#18181B] mt-1">
                        {entry.title}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleDailySpecialActive(entry)}
                      className={`px-3 py-1.5 text-xs font-display font-bold uppercase rounded-lg border cursor-pointer ${
                        entry.isActive
                          ? 'bg-white text-[#18181B] border-[#DCE4DF]'
                          : 'bg-[#047857] text-white border-[#047857]'
                      }`}
                    >
                      {entry.isActive ? 'Active · Pause' : 'Paused · Enable'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : activeTab === 'reviews' ? (
        <section className="space-y-6">
          <div className="pop-card bg-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-wider text-[#047857] mb-1">
                Student Feedback
              </p>
              <h2 className="font-display text-xl font-bold uppercase text-[#18181B]">
                Bowl Ratings &amp; Comments
              </h2>
              <p className="text-xs text-[#52525B] mt-1">
                Reviews submitted by students in My Orders after their order is marked completed.
              </p>
            </div>
            <div className="flex items-center gap-6 shrink-0">
              <div>
                <p className="text-xs text-[#52525B] mb-0.5">Avg Rating</p>
                <p className="font-mono text-2xl font-bold text-[#18181B] tabular-nums flex items-center gap-1.5">
                  <Star className="w-5 h-5 text-amber-500 fill-amber-500" aria-hidden="true" />
                  {averageRating}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#52525B] mb-0.5">Total Reviews</p>
                <p className="font-mono text-2xl font-bold text-[#EA580C] tabular-nums">
                  {ratings.length}
                </p>
              </div>
            </div>
          </div>

          {ratings.length === 0 ? (
            <div className="pop-card bg-white p-10 text-center">
              <h3 className="font-display text-lg font-bold uppercase text-[#18181B] mb-1">
                No bowl ratings yet
              </h3>
              <p className="text-sm text-[#52525B]">
                Once orders are completed and rated by students, their stars and comments appear here live.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {ratings.map((rev) => {
                const sec = (rev.createdAt as { seconds?: number } | undefined)?.seconds;
                const dateLabel = sec
                  ? new Date(sec * 1000).toLocaleString('en-NG', {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })
                  : 'Just now';

                return (
                  <article
                    key={rev.orderCode}
                    className="pop-card bg-white p-5"
                  >
                    <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-[#DCE4DF]">
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4, 5].map((star) => (
                          <Star
                            key={star}
                            className={`w-4 h-4 ${
                              star <= rev.rating
                                ? 'text-amber-500 fill-amber-500'
                                : 'text-[#D1D5DB]'
                            }`}
                            aria-hidden="true"
                          />
                        ))}
                        <span className="ml-1.5 font-mono text-xs font-bold text-[#18181B]">
                          {rev.rating}/5
                        </span>
                      </div>
                      <span className="font-mono text-xs text-[#52525B]">
                        {rev.orderCode} · {dateLabel}
                      </span>
                    </div>
                    <p className="text-xs font-medium text-[#52525B] mb-2">
                      {rev.itemsSummary}
                    </p>
                    <p className="text-sm text-[#18181B] leading-relaxed">
                      {rev.comment ? (
                        <>&ldquo;{rev.comment}&rdquo;</>
                      ) : (
                        <span className="text-[#6B7280] italic">No written comment left.</span>
                      )}
                    </p>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Vendor Access Security Card */}
          <section className="lg:col-span-5 pop-card bg-white p-6 sm:p-8">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#EA580C] mb-1">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
              <span>Vendor Access Security</span>
            </div>
            {vendorApiAvailable ? (
              vendorEnvOverrideActive ? (
                <div className="space-y-3">
                  <h2 className="font-display text-xl font-bold uppercase text-[#18181B]">
                    Sign-In PIN Managed on Server
                  </h2>
                  <p className="text-sm text-[#52525B] leading-relaxed">
                    Your sign-in phone number and PIN are locked in your server variables (<span className="font-mono font-semibold text-[#18181B]">VENDOR_PHONE</span> and <span className="font-mono font-semibold text-[#18181B]">VENDOR_PIN</span>). To change the PIN, update <span className="font-mono font-semibold text-[#18181B]">VENDOR_PIN</span> in your host settings and redeploy.
                  </p>
                </div>
              ) : (
              <>
                <h2 className="font-display text-xl font-bold uppercase text-[#18181B] mb-1">
                  Change Sign-In PIN
                </h2>
                <p className="text-sm text-[#52525B] mb-5">
                  Change your 4–8 number PIN anytime.
                </p>

                <form onSubmit={handleChangeVendorPin} className="space-y-4">
              <div>
                <label
                  htmlFor="cfg-current-pin"
                  className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                >
                  Current PIN
                </label>
                <input
                  id="cfg-current-pin"
                  type="password"
                  maxLength={32}
                  required
                  value={currentPinInput}
                  onChange={(e) => setCurrentPinInput(e.target.value)}
                  placeholder="Enter current PIN"
                  className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                />
              </div>

                <div>
                  <label
                    htmlFor="cfg-new-pin"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    New PIN (4–8 numbers)
                  </label>
                  <input
                    id="cfg-new-pin"
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]{4,8}"
                    minLength={4}
                    maxLength={8}
                    required
                    value={newPinInput}
                    onChange={(e) =>
                      setNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))
                    }
                    placeholder="Enter new PIN"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cfg-confirm-new-pin"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Enter New PIN Again
                  </label>
                  <input
                    id="cfg-confirm-new-pin"
                    type="password"
                    inputMode="numeric"
                    pattern="[0-9]{4,8}"
                    minLength={4}
                    maxLength={8}
                    required
                    value={confirmNewPinInput}
                    onChange={(e) =>
                      setConfirmNewPinInput(e.target.value.replace(/\D/g, '').slice(0, 8))
                    }
                    placeholder="Re-enter new PIN"
                    className="w-full px-3.5 py-2.5 text-sm font-mono tracking-widest bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                {changePinError && (
                  <p className="text-xs text-[#EA580C] bg-[#FEF2F2] border border-[#EA580C]/30 px-3.5 py-2.5 rounded-lg">
                    {changePinError}
                  </p>
                )}

                {changePinFeedback && (
                  <div className="flex items-center gap-2 text-xs font-medium text-[#18181B] bg-[#ECFDF5] border border-[#A7F3D0] px-3.5 py-2.5 rounded-xl">
                    <CheckCircle2 className="w-4 h-4 text-[#059669] shrink-0" aria-hidden="true" />
                    <span>{changePinFeedback}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={changingPin}
                  className="pop-btn inline-flex items-center gap-2 min-h-[44px] px-5 py-2.5 text-sm font-display font-bold uppercase tracking-wider text-white bg-[#EA580C] hover:bg-[#D9480F] disabled:opacity-50 rounded-xl cursor-pointer"
                >
                  <KeyRound className="w-4 h-4" aria-hidden="true" />
                  {changingPin ? 'Saving PIN...' : 'Save New PIN'}
                </button>
              </form>
              </>
              )
            ) : (
              <div className="space-y-4">
                <h2 className="font-display text-xl font-bold uppercase text-[#18181B]">
                  Shop Owner Signed In
                </h2>
                <p className="text-sm text-[#52525B] leading-relaxed">
                  Signed in as <span className="font-semibold text-[#18181B]">{user?.email}</span>.
                </p>
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleConnectCloudSync()}
                    className="pop-btn inline-flex items-center gap-2 min-h-[44px] px-4 py-2.5 text-xs font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] rounded-xl cursor-pointer"
                  >
                    Switch Account
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDisconnectCloudSync()}
                    className="min-h-[44px] px-4 py-2.5 text-xs font-display font-bold uppercase tracking-wider text-[#52525B] bg-[#F4F7F5] border border-[#DCE4DF] hover:text-[#18181B] rounded-xl cursor-pointer"
                  >
                    Sign Out
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Stand Bank Details & Booking Link Card */}
          <section className="lg:col-span-7 pop-card bg-white p-6 sm:p-8">
            <h2 className="font-display text-xl font-bold uppercase text-[#18181B] mb-1">
              Stand Bank Details &amp; Order Now Link
            </h2>
            <p className="text-sm text-[#52525B] mb-6">
              Changes update immediately across the Stand Website and Booking Portal.
            </p>

            <form onSubmit={handleSaveSettings} className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="cfg-stand-name"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Stand Name
                  </label>
                  <input
                    id="cfg-stand-name"
                    type="text"
                    required
                    maxLength={80}
                    value={formConfig.standName}
                    onChange={(e) =>
                      setFormConfig((p) => ({ ...p, standName: e.target.value }))
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>

                <div>
                  <label
                    htmlFor="cfg-prep-mins"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Avg Prep Time (Minutes)
                  </label>
                  <input
                    id="cfg-prep-mins"
                    type="number"
                    min={1}
                    max={120}
                    required
                    value={formConfig.prepTimeMinutes}
                    onChange={(e) =>
                      setFormConfig((p) => ({
                        ...p,
                        prepTimeMinutes: Number(e.target.value),
                      }))
                    }
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="cfg-location"
                  className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                >
                  UI Campus Location
                </label>
                <input
                  id="cfg-location"
                  type="text"
                  required
                  maxLength={120}
                  value={formConfig.campusLocation}
                  onChange={(e) =>
                    setFormConfig((p) => ({ ...p, campusLocation: e.target.value }))
                  }
                  className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                />
              </div>

              <div className="pt-4 border-t border-[#DCE4DF] space-y-4">
                <h3 className="font-display text-sm font-bold uppercase tracking-wider text-[#047857]">
                  Bank Transfer Account
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label
                      htmlFor="cfg-bank"
                      className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                    >
                      Bank / Fintech Name
                    </label>
                    <input
                      id="cfg-bank"
                      type="text"
                      required
                      maxLength={80}
                      value={formConfig.bankName}
                      onChange={(e) =>
                        setFormConfig((p) => ({ ...p, bankName: e.target.value }))
                      }
                      className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cfg-acct-num"
                      className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                    >
                      10-Digit Account Number
                    </label>
                    <input
                      id="cfg-acct-num"
                      type="text"
                      required
                      maxLength={10}
                      value={formConfig.accountNumber}
                      onChange={(e) =>
                        setFormConfig((p) => ({
                          ...p,
                          accountNumber: e.target.value,
                        }))
                      }
                      className="w-full px-3.5 py-2.5 text-sm font-mono bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                    />
                  </div>
                </div>
                <div>
                  <label
                    htmlFor="cfg-acct-name"
                    className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                  >
                    Account Holder Name
                  </label>
                  <input
                    id="cfg-acct-name"
                    type="text"
                    required
                    maxLength={100}
                    value={formConfig.accountName}
                    onChange={(e) =>
                      setFormConfig((p) => ({ ...p, accountName: e.target.value }))
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-[#DCE4DF] space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-bold text-[#18181B]">
                      External Booking Website Redirect
                    </h3>
                    <p className="text-xs text-[#52525B]">
                      Optional: Send &quot;Order Now&quot; clicks to an outside booking URL instead of the built-in booking portal.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    aria-label="Use external booking link"
                    checked={formConfig.useExternalBookingLink}
                    onChange={(e) =>
                      setFormConfig((p) => ({
                        ...p,
                        useExternalBookingLink: e.target.checked,
                      }))
                    }
                    className="w-4 h-4 accent-[#047857]"
                  />
                </div>

                {formConfig.useExternalBookingLink && (
                  <div>
                    <label
                      htmlFor="cfg-ext-url"
                      className="block text-xs font-bold uppercase tracking-wider text-[#18181B] mb-1.5"
                    >
                      External Booking URL
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="cfg-ext-url"
                        type="url"
                        maxLength={300}
                        value={formConfig.externalBookingUrl}
                        onChange={(e) =>
                          setFormConfig((p) => ({
                            ...p,
                            externalBookingUrl: e.target.value,
                          }))
                        }
                        placeholder="https://your-booking-site.example"
                        className="flex-1 px-3.5 py-2.5 text-sm bg-[#F4F7F5] border border-[#DCE4DF] rounded-xl text-[#18181B] focus:outline-none focus:border-[#047857] focus:bg-white"
                      />
                      <ExternalLink
                        className="w-4 h-4 text-[#52525B]"
                        aria-hidden="true"
                      />
                    </div>
                  </div>
                )}

                <label className="flex items-center gap-2.5 text-sm font-medium text-[#18181B] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={formConfig.isOpen}
                    onChange={(e) =>
                      setFormConfig((p) => ({ ...p, isOpen: e.target.checked }))
                    }
                    className="w-4 h-4 accent-[#047857]"
                  />
                  Stand is currently OPEN for bookings
                </label>
              </div>

              {settingsFeedback && (
                <div className="flex items-center gap-2 text-sm font-medium text-[#18181B] bg-[#ECFDF5] border border-[#A7F3D0] px-4 py-3 rounded-xl">
                  <CheckCircle2 className="w-4 h-4 text-[#059669]" aria-hidden="true" />
                  {settingsFeedback}
                </div>
              )}

              <button
                type="submit"
                disabled={savingSettings}
                className="pop-btn inline-flex items-center gap-2 min-h-[44px] px-5 py-3 text-sm font-display font-bold uppercase tracking-wider text-white bg-[#047857] hover:bg-[#065F46] disabled:opacity-50 rounded-xl cursor-pointer"
              >
                <Save className="w-4 h-4" aria-hidden="true" />
                {savingSettings ? 'Saving...' : 'Save Stand Settings'}
              </button>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
