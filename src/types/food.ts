// Gozi Food Delivery Vertical — Shared Domain Types
// Strictly separated from grocery orders & shops; zero mutation of legacy grocery contracts.

export type FoodImageRightsStatus =
  | 'OWNED_BY_GOZI'
  | 'PARTNER_PROVIDED'
  | 'COMPETITOR_SOURCE_APPROVAL_REQUIRED'
  | 'PUBLIC_DOMAIN_OR_LICENSED'
  | 'MISSING';

export type FoodOrderStatus =
  | 'pending_confirmation'
  | 'sent_to_restaurant'
  | 'accepted'
  | 'rejected'
  | 'awaiting_admin_intervention'
  | 'preparing'
  | 'ready_for_pickup'
  | 'rider_assigned'
  | 'picked_up'
  | 'on_the_way'
  | 'delivered'
  | 'cancelled'
  | 'refund_pending'
  | 'refunded';

export interface Restaurant {
  id: string;
  name: string;
  slug: string;
  description: string;
  logoUrl: string;
  coverImageUrl: string;
  cuisines: string[];
  address: string;
  area?: string;
  city: string;
  lat?: number | null;
  lng?: number | null;
  phone?: string;
  openingTime?: string;
  closingTime?: string;
  isOpen: boolean;
  isActive: boolean;
  isVisible: boolean;
  isAcceptingOrders: boolean;
  prepTimeMinutes: number;
  deliveryEstimateLabel?: string;
  minOrderRs: number;
  deliveryFeeRs: number;
  commissionPercent: number;
  acceptanceTimeoutSeconds: number;
  /** Only populated when verified from real data; null means unverified/hidden in UI */
  verifiedRating: number | null;
  ratingCount?: number | null;
  ratingSource?: string;
  offerTag?: string;
  isPopular?: boolean;
  isRecommended?: boolean;
  menuCount?: number;
  vegCount?: number;
  nonVegCount?: number;
  orderCount?: number;
  hasLogo?: boolean;
  hasCover?: boolean;
  loginId?: string;
  loginEmail?: string;
  authUid?: string;
  sourceName?: string;
  sourceUrl?: string;
  imageRightsStatus: FoodImageRightsStatus;
  locationVerifiedByAdmin: boolean;
  shopId?: string | null; // Optional link when partner operates both grocery shop & restaurant
  grossSales: number;
  completedOrders: number;
  pendingPayout: number;
  totalPaidOut: number;
  fcmToken?: string;
  expoPushToken?: string;
  pushTokenUpdatedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface RestaurantAccountMapping {
  uid: string;
  restaurantId: string;
  loginId: string;
  email: string;
  isActive: boolean;
  shopId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FoodCategory {
  id: string;
  restaurantId: string; // Restaurant ID or 'GLOBAL' for home discovery chips
  name: string;
  imageUrl?: string;
  displayOrder: number;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface FoodVariant {
  id: string;
  groupName: string; // e.g., "Size", "Portion"
  label: string; // e.g., "Quarter", "Half", "Full", "Medium"
  priceDelta: number; // Added to base price (or absolute override when isAbsolutePrice=true)
  isAbsolutePrice?: boolean;
  isRequired: boolean;
  isAvailable: boolean;
}

export interface FoodAddOn {
  id: string;
  groupName: string; // e.g., "Extras", "Toppings", "Sides"
  label: string;
  price: number;
  isRequired?: boolean;
  maxSelect?: number;
  isAvailable: boolean;
}

export interface FoodItem {
  id: string;
  restaurantId: string;
  restaurantName?: string;
  categoryId: string;
  categoryName: string;
  name: string;
  description: string;
  price: number;
  currency: 'NPR';
  isVeg?: boolean | null;
  imageUrl: string;
  imageSourceUrl?: string;
  imageRightsStatus: FoodImageRightsStatus;
  variants: FoodVariant[];
  addOns: FoodAddOn[];
  isAvailable: boolean;
  isPopular?: boolean;
  isBestSeller?: boolean;
  orderCount?: number;
  originalPrice?: number;
  discountPercent?: number;
  availabilityNote?: string; // e.g. "Saturday Only"
  displayOrder: number;
  sourceName?: string;
  sourceUrl?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FoodOrderItemSnapshot {
  foodItemId: string;
  name: string;
  categoryName: string;
  imageUrl: string;
  basePrice: number;
  selectedVariants: Array<{
    groupName: string;
    label: string;
    priceDelta: number;
    isAbsolutePrice?: boolean;
  }>;
  selectedAddOns: Array<{
    groupName: string;
    label: string;
    price: number;
  }>;
  specialInstructions?: string;
  unitPrice: number;
  qty: number;
  lineTotal: number;
}

export interface FoodOrderTimelineEvent {
  status: FoodOrderStatus;
  label: string;
  note?: string;
  actorRole: 'customer' | 'restaurant' | 'rider' | 'admin' | 'system';
  actorId?: string;
  timestamp: string;
}

export interface FoodOrder {
  id: string;
  foodOrderNumber: string; // e.g., "F-1001"
  parentCheckoutId?: string | null;
  userId: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: {
    fullAddress: string;
    landmark?: string;
    lat: number;
    lng: number;
  };
  restaurantId: string; // EXCLUSIVE — never silently substituted
  restaurantName: string;
  restaurantAddress: string;
  restaurantPhone?: string;
  restaurantLat?: number | null;
  restaurantLng?: number | null;
  items: FoodOrderItemSnapshot[];
  bill: {
    itemTotal: number;
    deliveryFee: number;
    smallOrderCharge?: number;
    promoCode?: string | null;
    promoDiscount?: number;
    discountTotal: number;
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
  };
  commissionPercent: number;
  commissionAmount: number;
  restaurantPayout: number;
  paymentMethod: 'COD';
  paymentStatus: 'pending' | 'collected' | 'refund_pending' | 'refunded';
  status: FoodOrderStatus;
  adminApprovalStatus?: 'PENDING' | 'APPROVED' | 'REJECTED';
  adminApprovedBy?: string | null;
  adminApprovedAt?: string | null;
  acceptanceDeadlineAt: string | null;
  requiresAdminIntervention: boolean;
  interventionReason?: string | null;
  rejectReason?: string | null;
  adminNotes?: string | null;
  riderId?: string | null;
  riderName?: string | null;
  riderPhone?: string | null;
  riderEstimatedEarning?: number | null;
  pickupOtp: string; // 6-digit
  pickupOtpVerified: boolean;
  pickupOtpVerifiedAt?: string | null;
  deliveryOtp: string; // 4-digit
  deliveryOtpVerified: boolean;
  deliveryOtpVerifiedAt?: string | null;
  acceptedAt?: string | null;
  preparingAt?: string | null;
  readyAt?: string | null;
  rejectedAt?: string | null;
  pickedUpAt?: string | null;
  onTheWayAt?: string | null;
  deliveredAt?: string | null;
  deliveredDate?: string | null; // YYYY-MM-DD
  cancelledAt?: string | null;
  timeline: FoodOrderTimelineEvent[];
  idempotencyKey?: string;
  createdAt: string;
  updatedAt: string;
}

export interface FoodOrderEvent {
  id: string;
  foodOrderId: string;
  foodOrderNumber: string;
  restaurantId: string;
  fromStatus: FoodOrderStatus | 'NONE';
  toStatus: FoodOrderStatus;
  actorId: string;
  actorRole: 'customer' | 'restaurant' | 'rider' | 'admin' | 'system';
  note?: string;
  createdAt: string;
}

export interface RestaurantLedgerEntry {
  id: string;
  restaurantId: string;
  foodOrderId?: string;
  foodOrderNumber?: string;
  type: 'FOOD_ORDER_DELIVERED' | 'REFUND_ADJUSTMENT' | 'PAYOUT_SETTLED';
  grossSales: number;
  commissionDeducted: number;
  discountAmount: number;
  netEarnings: number;
  note?: string;
  deliveredDate: string; // YYYY-MM-DD
  createdAt: string;
}

export interface FoodOffer {
  id: string;
  title: string;
  subtitle: string;
  code: string;
  restaurantId: string | 'ALL';
  discountType: 'FLAT' | 'PERCENT';
  discountValue: number;
  minOrderRs: number;
  maxDiscountRs?: number;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface FoodImportJob {
  id: string;
  fileName: string;
  restaurantCount: number;
  itemCount: number;
  duplicatesSkipped: number;
  errorsCount: number;
  status: 'PREVIEWED' | 'PUBLISHED' | 'FAILED';
  notes?: string;
  createdBy: string;
  createdAt: string;
}

export interface ParentCheckout {
  id: string;
  checkoutNumber: string; // e.g., "C-1001"
  userId: string;
  groceryOrderId: string | null;
  foodOrderIds: string[];
  grocerySubtotal: number;
  foodSubtotal: number;
  groceryDeliveryFee: number;
  foodDeliveryFee: number;
  discountTotal: number;
  grandTotal: number;
  paymentMethod: 'COD';
  status: 'ACTIVE' | 'PARTIAL_ISSUE' | 'COMPLETED' | 'CANCELLED';
  createdAt: string;
  updatedAt: string;
}

export interface FoodMetaBundle {
  version: number;
  updatedAt: string;
  restaurants: Restaurant[];
  categories: FoodCategory[];
  items: FoodItem[];
  offers: FoodOffer[];
}
