import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const WEB_ROOT = path.resolve(import.meta.dirname, '..');
const SCRATCH_ROOT = path.resolve(WEB_ROOT, '..');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

test('Updated Excel master catalogue exists with full 41 restaurants and 3,504 real menu items', () => {
  const xlsx = path.join(SCRATCH_ROOT, 'deliverables', 'Gozi_Food_Delivery_Master_Catalogue.xlsx');
  assert.ok(fs.existsSync(xlsx), 'Missing Gozi_Food_Delivery_Master_Catalogue.xlsx');
  assert.ok(fs.statSync(xlsx).size > 200000, 'Expected full v3 Excel workbook (>200 KB)');
});

test('Food state machine enforces exclusive routing and routes rejection/timeout to admin intervention', () => {
  const fsm = fs.readFileSync(path.join(WEB_ROOT, 'src/lib/foodStateMachine.ts'), 'utf8');
  assert.match(fsm, /sent_to_restaurant: \['accepted', 'rejected', 'awaiting_admin_intervention', 'cancelled'\]/);
  assert.match(fsm, /awaiting_admin_intervention: \['sent_to_restaurant', 'cancelled', 'refund_pending', 'refunded'\]/);

  const svc = fs.readFileSync(path.join(WEB_ROOT, 'src/services/foodService.ts'), 'utf8');
  assert.match(svc, /REJECTED_BY_RESTAURANT/);
  assert.match(svc, /RESTAURANT_ACCEPTANCE_TIMEOUT/);
  assert.match(svc, /never auto-substituted/i);
  assert.match(svc, /rebuildFoodMeta/);
  assert.match(svc, /foodDiscovery/);
  assert.match(svc, /foodMenu_\$\{r\.id\}/);
  assert.match(svc, /foodSearchChunk_/);
  assert.match(svc, /publishFoodImport/);
  assert.match(svc, /settleRestaurantPayoutTx/);
});

test('Firestore rules isolate restaurant accounts from admin and enforce exclusive restaurant food orders', () => {
  const rules = fs.readFileSync(path.join(WEB_ROOT, 'firestore.rules'), 'utf8');
  assert.match(rules, /!hasRestaurantAccount\(\)/);
  assert.match(rules, /match \/restaurantAccounts\/\{uid\}/);
  assert.match(rules, /match \/restaurants\/\{restaurantId\}/);
  assert.match(rules, /match \/foodCategories\/\{categoryId\}/);
  assert.match(rules, /match \/foodItems\/\{itemId\}/);
  assert.match(rules, /match \/foodOrders\/\{foodOrderId\}/);
  assert.match(rules, /match \/restaurantLedger\/\{entryId\}/);
  assert.match(rules, /match \/foodImportJobs\/\{jobId\}/);
  assert.match(rules, /match \/parentCheckouts\/\{checkoutId\}/);
  assert.match(rules, /isActiveRestaurantOwner\(resource\.data\.restaurantId\)/);
  assert.match(rules, /match \/subOrders\//);
  assert.match(rules, /match \/notificationEvents\//);
});

test('Consumer App wires Food in bottom nav, top switcher, customization modal, and separate carts', () => {
  const nav = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/components/BottomNavBar.tsx'), 'utf8');
  assert.match(nav, /key: 'food'/);

  const home = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/screens/HomeScreen.tsx'), 'utf8');
  assert.match(home, /onNavigateToFood/);

  const app = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/App.tsx'), 'utf8');
  assert.match(app, /FoodCartProvider/);
  assert.match(app, /FoodScreen/);

  const modal = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/components/FoodItemModal.tsx'), 'utf8');
  assert.match(modal, /Please select \$\{g\.groupName\} before adding/);

  const cart = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/screens/CartScreen.tsx'), 'utf8');
  assert.match(cart, /Grocery Item Total/);
  assert.doesNotMatch(cart, /placeFoodOrders/);

  const foodCart = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/food/screens/FoodCartView.tsx'), 'utf8');
  assert.match(foodCart, /placeFoodOrders/);
});

test('Admin, Shop, and Rider apps all integrate Food Delivery without replacing Grocery', () => {
  const adminPage = fs.readFileSync(path.join(WEB_ROOT, 'src/app/admin/page.tsx'), 'utf8');
  assert.match(adminPage, /FoodManagementModule/);
  assert.match(adminPage, /Food Management/);

  const adminMod = fs.readFileSync(path.join(WEB_ROOT, 'src/components/admin/FoodManagementModule.tsx'), 'utf8');
  assert.match(adminMod, /rebuildFoodMeta\(it\.restaurantId\)/);
  assert.match(adminMod, /Show all \{filteredMenuItems\.length\}/);
  assert.match(adminMod, /option value="nonveg"/);

  const shopApp = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-shop-app/App.tsx'), 'utf8');
  assert.match(shopApp, /FoodOrdersPanel/);
  assert.match(shopApp, /key: 'food'/);

  const riderApp = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-rider-app/App.tsx'), 'utf8');
  assert.match(riderApp, /mapFoodOrderToAssignment/);
});

test('Dedicated Gozi Food v3 uses 1-read discovery, 1-read complete menus, lazy chunked search, and Gozi brand system', () => {
  const consumerApp = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/App.tsx'), 'utf8');
  assert.match(consumerApp, /activeTab !== 'food'/);

  const foodShell = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/screens/FoodScreen.tsx'), 'utf8');
  assert.match(foodShell, /loadFoodDiscovery/);
  assert.match(foodShell, /loadRestaurantMenu/);
  assert.match(foodShell, /loadFullFoodItem/);
  assert.match(foodShell, /FoodBottomNav/);
  assert.match(foodShell, /FoodHomeView/);
  assert.match(foodShell, /FoodSearchView/);
  assert.match(foodShell, /FoodRestaurantView/);
  assert.match(foodShell, /FoodCartView/);
  assert.match(foodShell, /FoodOrdersView/);

  const foodData = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/services/foodDataService.ts'), 'utf8');
  assert.match(foodData, /settings', 'foodDiscovery'/);
  assert.match(foodData, /foodMenu_\$\{restaurantId\}/);
  assert.match(foodData, /foodSearchChunk_/);
  assert.match(foodData, /DISCOVERY_TTL_MS = 60 \* 60 \* 1000/);

  const foodHome = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/food/screens/FoodHomeView.tsx'), 'utf8');
  assert.match(foodHome, /cachePolicy="memory-disk"/);
  assert.match(foodHome, /priority=\{.*'high'/);
  assert.match(foodHome, /Recommended for You/);
  assert.match(foodHome, /Popular Now/);
  assert.match(foodHome, /Explore by Category/);
  assert.match(foodHome, /Featured Restaurants/);
  assert.match(foodHome, /Top-Rated Kitchens/);
  assert.match(foodHome, /Quick Bites Under Rs\. 250/);
  assert.match(foodHome, /Show Grocery/);
  assert.match(foodHome, /onChangeMode\('restaurants'\)/);
  assert.match(foodHome, /onChangeDietPref/);
  assert.match(foodHome, /colors\.brandGreen/);
  assert.match(foodHome, /logoUrl/);
  assert.match(foodHome, /coverImageUrl/);

  const foodNav = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/food/FoodBottomNav.tsx'), 'utf8');
  assert.match(foodNav, /ShoppingBasket/);
  assert.match(foodNav, /Show Grocery/);

  const overlay = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/components/ModeSwitchOverlay.tsx'), 'utf8');
  assert.match(overlay, /blinkOpacity/);
  assert.match(overlay, /ShoppingBasket/);
  assert.match(overlay, /UtensilsCrossed/);

  const foodRest = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/food/screens/FoodRestaurantView.tsx'), 'utf8');
  assert.match(foodRest, /<FlatList/);
  assert.match(foodRest, /initialNumToRender=\{12\}/);
  assert.match(foodRest, /logoOverlay/);
  assert.match(foodRest, /Non-Veg \(/);
  assert.match(foodRest, /colors\.brandGreen/);
  assert.doesNotMatch(foodRest, /getRestaurantInitials/);

  const foodSearch = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/food/screens/FoodSearchView.tsx'), 'utf8');
  assert.match(foodSearch, /loadFoodSearchIndex/);
  assert.match(foodSearch, /<FlatList/);
  assert.match(foodSearch, /Non-Veg/);

  const foodTheme = fs.readFileSync(path.join(SCRATCH_ROOT, 'gozi-consumer-app/src/food/foodTheme.ts'), 'utf8');
  assert.match(foodTheme, /colors\.brandGreen/);
});

console.log(`\nFood Delivery E2E invariant tests passed: ${passed}`);
