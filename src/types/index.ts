// =====================================================================
// GOZI QUICK-COMMERCE SCHEMA & TYPES (Production-Grade)
// =====================================================================

// Exact cross-app Order Lifecycle Statuses (backward-compatible + multi-shop stages)
export type OrderStatus =
  | 'pending_admin_approval'
  | 'pending_shop_acceptance'
  | 'awaiting_admin_contact'
  | 'requires_alternative_shop'
  | 'all_shops_confirmed'
  | 'awaiting_rider'
  | 'ready_for_delivery'
  | 'processing'
  | 'partially_accepted'
  | 'shops_preparing'
  | 'ready_for_pickup'
  | 'assigned'
  | 'rider_accepted'
  | 'pickup_in_progress'
  | 'partially_picked_up'
  | 'out_for_delivery'
  | 'delivery_verification_pending'
  | 'partially_cancelled'
  | 'requires_admin_attention'
  | 'pending'
  | 'placed'
  | 'finding_shops'
  | 'pending_acceptance'
  | 'shop_accepted'
  | 'preparing'
  | 'packing'
  | 'packed'
  | 'queued_for_rider'
  | 'waiting_for_rider'
  | 'needs_admin_intervention'
  | 'ready_to_deliver'
  | 'rider_assigned'
  | 'handover'
  | 'picked_up'
  | 'on_the_way'
  | 'reached'
  | 'delivered'
  | 'rejected'
  | 'cancelled'
  | 'failed';

export type FulfillmentStage =
  | 'ORDER_PLACED'
  | 'FINDING_SHOPS'
  | 'WAITING_FOR_SHOP_ACCEPTANCE'
  | 'SHOP_ACCEPTED'
  | 'PREPARING'
  | 'PACKED'
  | 'WAITING_FOR_RIDER'
  | 'RIDER_ASSIGNED'
  | 'RIDER_PICKING_UP'
  | 'PICKED_UP'
  | 'ON_THE_WAY'
  | 'DELIVERY_IN_PROGRESS'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'FAILED';

export interface OrderTimelineEvent {
  status: string;
  stage?: FulfillmentStage;
  title: string;
  description?: string;
  actor?: string;
  at: string;
}

export interface AssignmentAttempt {
  shopId: string;
  shopName: string;
  subOrderId?: string;
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'TIMED_OUT' | 'CANCELLED' | 'INVALIDATED';
  reason?: string;
  attemptedAt: string;
  respondedAt?: string;
}

export interface ProductVariant {
  id: string;
  label: string; // e.g. "500g", "1 kg", "Chocolate", "Large"
  unit?: string; // Optional pack size/unit label e.g. "500 ml"
  mrp: number;
  sellingPrice: number;
  costPrice?: number;
  discountPercent?: number;
  inStock?: boolean;
  imageUrl?: string;
}

export interface OrderItem {
  productId: string; // e.g. "P-1001" or doc id
  variantId?: string;
  variantLabel?: string;
  name: string;
  unit: string;
  price: number; // Selling Price (Rs.)
  costPrice?: number; // Cost Price for profit calculation (Rs.)
  qty: number;
  imageUrl: string;
  categoryId?: string;
  categoryName?: string;
  shopId?: string;
  shopName?: string;
}

export interface PickupStop {
  stopOrder?: number;
  shopId: string;
  shopName: string;
  shopPhone?: string;
  shopAddress?: string;
  address?: string;
  lat: number;
  lng: number;
  phone?: string;
  subOrderId?: string;
  subOrderNumber?: string;
  status?: string;
  items?: Array<{
    productId: string;
    name: string;
    qty: number;
    unitPrice: number;
  }>;
  subtotal?: number;
  platformFee?: number;
  shopPayout?: number;
  pickedUp?: boolean;
}

export interface OrderBill {
  itemTotal: number;
  deliveryFee: number;
  smallOrderCharge?: number;
  promoCode?: string | null;
  promoDiscount?: number;
  discountTotal?: number;
  grandTotal: number;
  rawDeliveryFee?: number;
  distanceKm?: number;
  distanceFallbackUsed?: boolean;
  distanceSource?: 'gps' | 'fallback';
  pricingSnapshot?: {
    firstKmFee: number;
    additionalKmFee: number;
    freeDeliveryThreshold: number;
    smallOrderThreshold: number;
    smallOrderCharge: number;
  };
}

export interface RiderDetails {
  id: string; // e.g. "RIDER-01"
  name: string;
  phone: string;
  vehicleNumber?: string;
  photoUrl?: string;
  lat?: number;
  lng?: number;
}

export interface Order {
  id: string;
  orderNumber: string; // "G-1001", "G-1002", etc.
  userId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: {
    fullAddress: string;
    landmark?: string;
    lat: number;
    lng: number;
  };
  items: OrderItem[];
  bill: OrderBill;
  paymentMethod: 'COD';
  paymentStatus?: 'pending' | 'collected' | 'refunded' | 'failed';
  status: OrderStatus;
  fulfillmentStage?: FulfillmentStage;
  riderId: string | null;
  riderName?: string | null;
  riderPhone?: string | null;
  riderDetails?: RiderDetails | null;
  storeId?: string;
  shopIds?: string[];
  excludedShopIds?: string[];
  subOrderIds?: string[];
  pickupStops?: PickupStop[];
  platformFeeTotal?: number;
  deliveryEtaMinutes?: number;
  specialInstructions?: string;
  failureReason?: string;
  fallbackCategory?: 'SHOP_FALLBACK' | 'RIDER_FALLBACK' | null;
  excludedRiderIds?: string[];
  idempotencyKey?: string;
  cancelReason?: string;
  customerDeliveryOtp?: string;
  parentPickupOtp?: string;
  deliveryOtpVerified?: boolean;
  deliveryOtpVerifiedAt?: string;
  adminApprovalStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  timeline?: OrderTimelineEvent[];
  assignmentAttempts?: AssignmentAttempt[];
  placedAt?: any;
  acceptedAt?: any;
  preparingAt?: any;
  packedAt?: any;
  handoverAt?: any;
  deliveredAt?: any;
  deliveredDate?: string; // "YYYY-MM-DD" for targeted today/date queries
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------
// Storefront Hierarchy: Sections -> Categories -> Products
// ---------------------------------------------------------------------

export interface StoreSection {
  id: string;
  name: string; // e.g. 'Grocery & Kitchen', 'Snacks & Drinks', 'Late Night Combos'
  slug: string;
  displayOrder: number; // Order in storefront (1, 2, 3...)
  isActive: boolean;
  isCuratedShelf?: boolean; // For 3-column product-only shelf like Late Night Combos, Frozen, Trending
  shelfType?: 'combos' | 'frozen' | 'trending' | 'standard';
  description?: string;
  iconName?: string;
}

export interface HomeShelf {
  id: string;
  title: string;
  subtitle?: string;
  linkedCategoryId?: string;
  productIds: string[];
  displayOrder: number;
  isActive: boolean;
}

export interface Category {
  id: string;
  name: string;
  slug?: string;
  sectionId: string; // Parent Section ID
  sectionName?: string; // Cached Section Name
  imageUrl: string;
  subCategories?: string[]; // e.g. ["Daal", "Moong ko Dal", "Basmati Rice"]
  displayOrder: number;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface Product {
  id: string;
  productNumber?: string; // Sequential "P-1001", "P-1002"
  name: string;
  description: string;
  sectionId: string; // Parent Section
  sectionName?: string;
  categoryId: string; // Parent Category
  categoryName?: string;
  subCategory?: string; // Sub-category e.g. "Moong ko Dal"
  unit: string; // e.g. "500g", "1L", "1 Pack", "Combo Set"
  mrp: number; // MRP in Rs.
  sellingPrice: number; // Selling Price in Rs.
  costPrice?: number; // Cost Price in Rs. (for profit calculations)
  discountPercent?: number;
  variants?: ProductVariant[]; // Optional sizes / flavors / varieties
  images: string[];
  inStock: boolean;
  stockQuantity?: number | null; // null = unlimited/manual, number = auto-decrement
  trackStock?: boolean;
  isHidden?: boolean;
  
  // Shelf placement checkboxes & consumer feed psychology
  isTrending?: boolean;
  isCombo?: boolean;
  isFrozen?: boolean;
  feedPriority?: number; // Priority score for discovery feed (high-impulse items first: salt, oil, chocolates)
  
  // Performance metrics
  totalSold?: number; // Total pieces/units sold
  totalRevenue?: number; // Total Rs. revenue generated
  
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------
// Riders Fleet & Payout Ledger
// ---------------------------------------------------------------------

export type RiderStatus = 'online' | 'busy' | 'offline' | 'on_break';
export type RiderType = 'FULL_TIME' | 'PART_TIME';
export type RiderVehicleType = 'BIKE' | 'CYCLE';
export type CommissionType = 'fixed' | 'percentage';

export interface RiderPayoutRecord {
  id: string;
  amount: number;
  paymentMethod: 'Cash' | 'eSewa' | 'Khalti' | 'Bank Transfer';
  note?: string;
  recordedBy: string; // Admin email
  createdAt: string;
}

export interface Rider {
  id: string;
  riderNumber: string; // e.g. "RIDER-01", "RIDER-02"
  authUid?: string; // Firebase Auth UID mapped via riderAccounts/{uid}
  username?: string; // Unique Rider App username
  name: string;
  phone: string; // Nepali +977
  photoUrl?: string;
  address: string; // Hetauda ward/area
  zone?: string; // Assigned operating zone e.g. "Hetauda Central"
  vehicleNumber: string; // e.g. "Na 45 Pa 6789"
  vehicleType?: RiderVehicleType; // 'BIKE' | 'CYCLE'
  maxDeliveryDistanceKm?: number; // e.g. 2 for CYCLE
  riderType?: RiderType; // 'FULL_TIME' | 'PART_TIME'
  dailyDeliveryTarget?: number; // Default 12 for FULL_TIME
  lastDeliveryCompletedAt?: string; // ISO timestamp for 5-min soft cooldown
  
  // Legacy fields (kept optional for backward compatibility; never write plaintext passwords)
  loginId?: string;
  loginPin?: string;
  mustChangePassword?: boolean;
  
  // Payout & Shift Configuration
  commissionType: CommissionType; // 'fixed' Rs/order or 'percentage'
  commissionRate: number; // e.g. Rs. 35 per delivery or 10%
  baseAllowance?: number; // Daily base allowance in Rs.
  monthlySalary?: number; // Full-time fixed monthly salary in Rs.
  shiftStartTime?: string; // e.g. "09:00"
  shiftEndTime?: string; // e.g. "18:00"
  breakMinutes?: number; // Configurable break minutes
  breakEnabled?: boolean;
  workingDays?: number[]; // 0=Sun..6=Sat
  overtimeRiderPct?: number; // Default 80
  partTimeRiderPct?: number; // Default 90
  
  // Live Status & Tracking
  status: RiderStatus;
  isActive: boolean; // Active vs Suspended
  currentOrderId: string | null;
  currentAssignmentId?: string | null;
  lat?: number;
  lng?: number;
  lastLocationAt?: string;
  fcmToken?: string;
  expoPushToken?: string;
  pushTokenUpdatedAt?: string;
  lastLoginAt?: string;
  
  // Performance & Cash Ledger
  todayDeliveries: number;
  todayEarnings: number;
  goalDate?: string;
  goalWindowClosedDate?: string;
  goalHistory?: Record<string, {
    date: string;
    completed: number;
    target: number;
    status: 'COMPLETED' | 'MISSED';
    leftBy: number;
  }>;
  totalDeliveries: number;
  unpaidBalance: number; // Current unpaid balance due to rider in Rs.
  totalEarnings: number; // Lifetime total earnings
  cashToDeposit?: number; // Separate COD cash owed by rider to Gozi in Rs.
  missedAssignmentsCount?: number;
  failedDeliveriesCount?: number;
  professionalismScore?: number; // 0-100 reliability score
  penaltiesTotal?: number;
  lastPayoutDate?: string;
  payoutHistory?: RiderPayoutRecord[];
  
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------
// Store Configuration & Settings
// ---------------------------------------------------------------------

export interface AppConfig {
  isStoreOpen: boolean;
  deliveryFee: number;
  freeDeliveryAbove: number;
  minOrderValue: number;
  estimatedMinutesText: string;
  catalogVersion: number;
  sectionOrder?: string[]; // Array of Section IDs defining display order
  cloudinaryConfig?: {
    cloudName: string;
    uploadPreset: string;
    enabled: boolean;
  };
  storeCoordinates?: {
    lat: number;
    lng: number;
  };
  routingConfig?: {
    maxShopClusterDistanceKm: number;
    maxCustomerDistanceKm: number;
    maxDeliveryTimeMinutes: number;
    maxShopsPerOrder: number;
    maxRiderDetourKm: number;
    shopAcceptanceTimeoutSeconds?: number;
  };
  updatedAt?: string;
}

export interface AdminUser {
  email: string;
  name?: string;
  role: 'owner' | 'admin' | 'manager' | 'support';
  active: boolean;
  addedAt: string;
}

// ---------------------------------------------------------------------
// Daily & Global Finance / Product Breakdown Analytics
// ---------------------------------------------------------------------

export interface SoldProductDailySummary {
  productId: string;
  name: string;
  categoryName?: string;
  qty: number; // Pieces sold
  revenue: number; // Gross Rs.
  profit: number; // Net Rs. (sellingPrice - costPrice) * qty
}

export interface DailyAnalytics {
  date: string; // YYYY-MM-DD
  totalOrders: number;
  deliveredOrders: number;
  cancelledOrders: number;
  totalRevenue: number; // Gross sales Rs.
  totalDeliveryFees: number; // Delivery fees Rs.
  totalProfit: number; // Net profit Rs.
  totalPiecesSold: number; // Total item units sold
  productsSold?: Record<string, SoldProductDailySummary>; // Product breakdown map
  updatedAt?: string;
}

export interface GlobalAnalytics {
  allTimeOrders: number;
  allTimeDelivered: number;
  allTimeRevenue: number;
  allTimeProfit: number;
  allTimePiecesSold: number;
  lastUpdated?: string;
}

// ---------------------------------------------------------------------
// Partner Shops & Master Catalog Mapping
// ---------------------------------------------------------------------

export interface ShopStockEntry {
  inStock: boolean;
  stockCount: number;
  reservedCount?: number;
  priceOverride?: number | null;
  updatedAt?: string;
}

export interface ShopPayoutRecord {
  id: string;
  amount: number;
  paymentMethod: 'Cash' | 'eSewa' | 'Khalti' | 'Bank Transfer';
  note?: string;
  recordedBy: string;
  createdAt: string;
}

export interface Shop {
  id: string;
  shopNumber?: string; // e.g. "SHOP-01"
  name: string;
  ownerName: string;
  phone: string;
  openTime: string; // e.g. "06:00"
  closeTime: string; // e.g. "23:00"
  operatingHoursEnabled?: boolean;
  isOpen: boolean;
  isAcceptingOrders?: boolean;
  isTemporarilyClosed?: boolean;
  temporaryClosedReason?: string;
  temporaryClosedUntil?: string | null;
  isActive: boolean;
  latitude: number;
  longitude: number;
  address: string;
  landmark?: string;
  operationalZone?: string;
  prepTimeMinutes?: number;
  // Independent Shop Auth (no plaintext passwords ever stored!)
  loginId?: string;
  authUid?: string;
  mustChangePassword?: boolean;
  // Category & Single-Product Mapping from Master Catalog
  assignedCategories: string[]; // Array of Category IDs
  assignedProductIds: string[]; // Array of Master Product IDs
  shopStock: Record<string, ShopStockEntry>; // Map of productId -> stock entry
  // Platform Fee Settings
  platformFeePercent: number; // e.g. 10 (%)
  platformFeeFlat?: number; // optional flat Rs. per order
  // Financial & Order Stats
  grossSales: number;
  completedOrders: number;
  cancelledOrders: number;
  platformFeesOwed: number;
  pendingPayout: number;
  totalPaidOut: number;
  payoutHistory?: ShopPayoutRecord[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------
// Multi-Shop Sub-Orders, Shop Auth Mapping & Immutable Financial Ledger
// ---------------------------------------------------------------------

export type SubOrderStatus =
  | 'PENDING_ACCEPTANCE'
  | 'AWAITING_ADMIN_CONTACT'
  | 'ACCEPTED'
  | 'PREPARING'
  | 'PACKED'
  | 'ASSIGNED_TO_RIDER'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'REJECTED'
  | 'CANCELLED'
  | 'TIMED_OUT'
  | 'FAILED';

export interface SubOrderItem {
  productId: string;
  name: string;
  imageUrl: string;
  unit: string;
  qty: number;
  unitPrice: number;
  costPrice?: number;
  subtotal: number;
  categoryId?: string;
  categoryName?: string;
}

export interface ReassignmentHistoryEntry {
  fromShopId: string;
  fromShopName: string;
  toShopId?: string;
  toShopName?: string;
  reason: string;
  at: string;
}

export interface SubOrder {
  id: string;
  subOrderNumber: string; // e.g. "G-1001-S1"
  parentOrderId: string;
  parentOrderNumber: string;
  shopId: string;
  shopName: string;
  shopPhone?: string;
  shopAddress: string;
  shopLat: number;
  shopLng: number;
  stopOrder: number;
  customerName: string;
  customerPhone: string;
  deliveryAddress: {
    fullAddress: string;
    landmark?: string;
    lat: number;
    lng: number;
  };
  items: SubOrderItem[];
  subtotal: number;
  platformFee: number;
  shopEarnings: number;
  pickupOtp?: string;
  pickupOtpVerified?: boolean;
  pickupOtpVerifiedAt?: string;
  specialInstructions?: string;
  status: SubOrderStatus;
  rejectReason?: string;
  failureReason?: string;
  stockReserved?: boolean;
  stockCommitted?: boolean;
  acceptanceDeadlineAt?: string;
  riderId?: string | null;
  riderName?: string | null;
  riderPhone?: string | null;
  reassignmentHistory?: ReassignmentHistoryEntry[];
  acceptedAt?: string;
  preparingAt?: string;
  packedAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  deliveredDate?: string;
  cancelledAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorEmail: string;
  actorUid?: string;
  action: string;
  targetType: 'order' | 'subOrder' | 'shop' | 'rider' | 'config';
  targetId: string;
  details: string;
  metadata?: Record<string, any>;
  createdAt: string;
}

export interface ShopAccountMapping {
  uid: string;
  shopId: string;
  loginId: string;
  email: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ShopLedgerEntry {
  id: string;
  shopId: string;
  subOrderId: string;
  subOrderNumber: string;
  parentOrderId: string;
  parentOrderNumber: string;
  type: 'ORDER_DELIVERED' | 'REFUND_ADJUSTMENT' | 'PAYOUT_SETTLED';
  grossSales: number;
  commissionDeducted: number;
  refundAdjustment: number;
  netEarnings: number;
  itemsSummary: Array<{
    productId: string;
    name: string;
    qty: number;
    revenue: number;
  }>;
  deliveredDate: string; // YYYY-MM-DD
  createdAt: string;
}

export interface StockAdjustmentLog {
  id: string;
  shopId: string;
  productId: string;
  productName: string;
  delta: number;
  previousStock: number;
  newStock: number;
  reason:
    | 'MANUAL_ADJUSTMENT'
    | 'ORDER_ACCEPTED_RESERVE'
    | 'ORDER_PICKED_UP_COMMIT'
    | 'ORDER_RELEASE_RESERVATION';
  actorUid: string;
  referenceId?: string;
  createdAt: string;
}


// ---------------------------------------------------------------------
// Gozi Rider Operations: Auth, Shifts, Slots, Assignments, Ledgers, Hotspots
// ---------------------------------------------------------------------

export interface RiderAccountMapping {
  uid: string;
  riderId: string;
  username: string;
  email: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RiderOpsConfig {
  defaultFullTimeSalary: number; // Default Rs. 8000
  defaultShiftStartTime: string; // "09:00"
  defaultShiftEndTime: string; // "18:00"
  defaultBreakMinutes: number;
  defaultWorkingDays: number[]; // [0,1,2,3,4,5]
  overtimeRiderPct: number; // Legacy fallback
  partTimeRiderPct: number; // Legacy fallback
  // Blinkit / Zepto Per-Order Payout Model (Customer deliveryFee is hidden from rider)
  payoutBaseRs: number; // e.g. 15
  payoutPerKmAfter1KmRs: number; // e.g. 4
  payoutMaxDistanceBonusRs: number; // e.g. 16
  payoutFullTimeMinRs: number; // e.g. 20
  payoutFullTimeMaxRs: number; // e.g. 35
  payoutOvertimeMaxRs: number; // e.g. 50
  payoutPartTimeMinRs: number; // e.g. 20
  payoutPartTimeMaxRs: number; // e.g. 50
  nightShiftStartTime: string; // "21:00"
  nightShiftEndTime: string; // "00:00"
  payoutNightMinRs: number; // e.g. 30
  payoutNightMaxRs: number; // e.g. 60
  assignmentAckTimeoutSeconds: number; // e.g. 120
  missedAssignmentPenaltyRs: number; // e.g. 50
  slotCancellationWindowMinutes: number; // e.g. 60
  zones: string[];
  updatedAt?: string;
}

export interface RiderOvertimeRequest {
  id: string;
  riderId: string;
  riderName: string;
  date: string; // YYYY-MM-DD
  requestedStartTime: string; // HH:mm
  requestedEndTime: string; // HH:mm
  approvedStartTime?: string; // HH:mm
  approvedEndTime?: string; // HH:mm
  reason?: string;
  status: 'pending' | 'approved' | 'rejected' | 'modified';
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RiderSlot {
  id: string;
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  zone: string;
  eligibleCategories: string[]; // e.g. ['ALL'] or ['Grocery', 'Food']
  maxRiders: number;
  bookedCount: number;
  status: 'open' | 'full' | 'closed' | 'cancelled';
  bookingDeadline: string; // ISO
  cancellationWindowMinutes: number;
  incentiveAmount?: number; // Rs.
  expectedDemand?: 'LOW' | 'MEDIUM' | 'HIGH';
  createdAt: string;
  updatedAt: string;
}

export interface RiderSlotBooking {
  id: string; // `${slotId}_${riderId}`
  slotId: string;
  riderId: string;
  riderName: string;
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  zone: string;
  status: 'BOOKED' | 'CANCELLED' | 'COMPLETED';
  bookedAt: string;
  cancelledAt?: string;
  cancelReason?: string;
  updatedAt: string;
}

export type RiderAssignmentStatus =
  | 'ASSIGNED'
  | 'PENDING_ACK' // Legacy alias for ASSIGNED
  | 'READY'
  | 'ARRIVED_AT_SHOP'
  | 'PICKED_UP'
  | 'DELIVERED'
  | 'FAILED'
  | 'MISSED'
  | 'REASSIGNED'
  | 'REASSIGNED_BUSY'
  | 'CANCELLED';

export interface RiderAssignment {
  id: string;
  orderId: string;
  orderNumber: string;
  riderId: string;
  riderName: string;
  riderPhone: string;
  riderType: RiderType;
  vehicleType?: RiderVehicleType;
  zone: string;
  shopNames: string[];
  pickupStops: PickupStop[];
  parentPickupOtp?: string;
  pickupOtps?: Record<string, { otp: string; verified: boolean; verifiedAt?: string }>;
  customerName: string;
  customerPhone: string;
  customerAddress: string;
  dropoffLat: number;
  dropoffLng: number;
  deliveryCharge?: number; // Admin/internal only — never display to rider
  distanceKm?: number;
  plannedRouteDistanceKm?: number;
  pickupCount?: number;
  cooldownApplied?: boolean;
  payoutStatus?: 'offered' | 'accepted' | 'earned' | 'payable' | 'paid' | 'reversed';
  riderEstimatedEarning: number;
  payoutBreakdown?: {
    baseRs: number;
    distanceRs: number;
    volumeSupplyRs: number;
    professionalismRs: number;
    minFloorRs: number;
    maxCapRs: number;
  };
  paymentMethod: 'cod' | 'online';
  codAmountToCollect: number;
  status: RiderAssignmentStatus;
  attemptNumber: number;
  assignedAt: string;
  acknowledgementDeadlineAt?: string;
  acknowledgedAt?: string;
  busyReason?: string;
  reassignedAt?: string;
  adminExceptionRequested?: boolean;
  arrivedAtShopAt?: string;
  pickedUpAt?: string;
  deliveredAt?: string;
  failedAt?: string;
  failedReason?: string;
  deliveryNote?: string;
  deliveryOtp?: string;
  proofPhotoUrl?: string;
  isOvertime?: boolean;
  isNightShift?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RiderLocation {
  riderId: string;
  riderName: string;
  riderType: RiderType;
  zone: string;
  status: RiderStatus;
  lat: number;
  lng: number;
  heading?: number;
  speed?: number;
  accuracy?: number;
  isMoving: boolean;
  currentOrderId: string | null;
  updatedAt: string;
}

export interface RiderFinancialLedgerEntry {
  id: string; // e.g. PT_${orderId}_${riderId} or OT_${orderId}_${riderId}
  riderId: string;
  riderName: string;
  riderType: RiderType;
  orderId?: string;
  orderNumber?: string;
  assignmentId?: string;
  entryType:
    | 'PART_TIME_DELIVERY_SHARE'
    | 'FULL_TIME_OVERTIME_SHARE'
    | 'SLOT_INCENTIVE'
    | 'MONTHLY_SALARY_ACCRUAL'
    | 'PENALTY_DEDUCTION'
    | 'PENALTY_WAIVER'
    | 'REVERSAL_ADJUSTMENT'
    | 'PAYOUT_SETTLED';
  grossDeliveryCharge: number;
  riderSharePct: number;
  goziSharePct: number;
  riderAmount: number; // positive credit or negative adjustment/payout
  goziAmount: number;
  note?: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
}

export interface RiderCashLedgerEntry {
  id: string; // COD_${orderId} or DEP_${timestamp}_${riderId}
  riderId: string;
  riderName: string;
  orderId?: string;
  orderNumber?: string;
  type: 'COD_COLLECTED' | 'DEPOSIT_DECLARED';
  amount: number;
  method?: 'CASH_HUB' | 'ESEWA' | 'KHALTI' | 'BANK';
  reference?: string;
  note?: string;
  status: 'CONFIRMED' | 'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED';
  verifiedBy?: string;
  verifiedAt?: string;
  rejectionReason?: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
  updatedAt: string;
}

export interface RiderPenalty {
  id: string;
  riderId: string;
  riderName: string;
  assignmentId?: string;
  orderId?: string;
  orderNumber?: string;
  reason: 'MISSED_ASSIGNMENT' | 'LATE_ARRIVAL' | 'MANUAL';
  description: string;
  amount: number;
  status: 'ACTIVE' | 'DISPUTED' | 'WAIVED' | 'UPHELD';
  disputeReason?: string;
  disputedAt?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RiderHotspot {
  id: string;
  zone: string;
  label: string;
  lat: number;
  lng: number;
  orderCount: number;
  demandLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'SURGE';
  radiusMeters: number;
  isCustom?: boolean;
  nearestRiderId?: string;
  nearestRiderName?: string;
  nearestRiderDistanceKm?: number;
  updatedAt: string;
}
