import { lazy, Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { SignedInBoundary, SignedOutBoundary } from './pages/AuthBoundary.jsx';
import PageSkeleton from './pages/PageSkeleton.jsx';
import { SessionProvider } from './SessionContext.jsx';
import { useSession } from './useSession.js';
import { ConfirmProvider } from './pages/ConfirmProvider.jsx';

const page = (loadModule) => lazy(loadModule);

const Landing = page(() => import('./pages/standalone/Landing.jsx'));
const About = page(() => import('./pages/standalone/About.jsx'));
const Pricing = page(() => import('./pages/standalone/Pricing.jsx'));
const Contact = page(() => import('./pages/standalone/Contact.jsx'));
const Login = page(() => import('./pages/standalone/Login.jsx'));
const Registration = page(() => import('./pages/standalone/Registration.jsx'));
const SignupWelcome = page(() => import('./pages/standalone/SignupWelcome.jsx'));
const EmailVerification = page(() => import('./pages/standalone/EmailVerification.jsx'));
const ForgotPassword = page(() => import('./pages/standalone/ForgotPassword.jsx'));
const ResetPassword = page(() => import('./pages/standalone/ResetPassword.jsx'));

const BusinessDashboardPage = page(() => import('./pages/standalone/BusinessDashboardPage.jsx'));
const PointOfSalePage = page(() => import('./pages/standalone/PointOfSalePage.jsx'));
const CheckoutPage = page(() => import('./pages/standalone/CheckoutPage.jsx'));
const PaymentPage = page(() => import('./pages/standalone/PaymentPage.jsx'));
const QRPaymentPage = page(() => import('./pages/standalone/QRPaymentPage.jsx'));
const PaymentConfirmationPage = page(() => import('./pages/standalone/PaymentConfirmationPage.jsx'));
const PublicQrPaymentPage = page(() => import('./pages/standalone/PublicQrPaymentPage.jsx'));
const PublicReceiptPage = page(() => import('./pages/standalone/PublicReceiptPage.jsx'));
const CustomerDisplayPage = page(() => import('./pages/standalone/CustomerDisplayPage.jsx'));
const OrdersDirectoryPage = page(() => import('./pages/standalone/OrdersDirectoryPage.jsx'));
const OrderDetailsPage = page(() => import('./pages/standalone/OrderDetailsPage.jsx'));

const ProductsPage = page(() => import('./pages/standalone/ProductsPage.jsx'));
const ProductImportPage = page(() => import('./pages/standalone/ProductImportPage.jsx'));
const AddProductPage = page(() => import('./pages/standalone/AddProductPage.jsx'));
const EditProductPage = page(() => import('./pages/standalone/EditProductPage.jsx'));
const ProductDetailsPage = page(() => import('./pages/standalone/ProductDetailsPage.jsx'));
const CategoriesPage = page(() => import('./pages/standalone/CategoriesPage.jsx'));
const ProductVariationsPage = page(() => import('./pages/standalone/ProductVariationsPage.jsx'));
const BarcodeManagementPage = page(() => import('./pages/standalone/BarcodeManagementPage.jsx'));
const InventoryOverviewPage = page(() => import('./pages/standalone/InventoryOverviewPage.jsx'));
const StockAdjustmentPage = page(() => import('./pages/standalone/StockAdjustmentPage.jsx'));
const StockHistoryPage = page(() => import('./pages/standalone/StockHistoryPage.jsx'));
const LowStockPage = page(() => import('./pages/standalone/LowStockPage.jsx'));
const DamagedProductsPage = page(() => import('./pages/standalone/DamagedProductsPage.jsx'));
const ReturnsPage = page(() => import('./pages/standalone/ReturnsPage.jsx'));
const StockTransfersPage = page(() => import('./pages/standalone/StockTransfersPage.jsx'));
const CustomersPage = page(() => import('./pages/standalone/CustomersPage.jsx'));
const AddCustomerPage = page(() => import('./pages/standalone/AddCustomerPage.jsx'));
const CustomerDetailsPage = page(() => import('./pages/standalone/CustomerDetailsPage.jsx'));
const CustomerPurchaseHistoryPage = page(() => import('./pages/standalone/CustomerPurchaseHistoryPage.jsx'));
const SuppliersPage = page(() => import('./pages/standalone/SupplierPurchasePages.jsx').then((module) => ({ default: module.SuppliersPage })));
const PurchasesPage = page(() => import('./pages/standalone/SupplierPurchasePages.jsx').then((module) => ({ default: module.PurchasesPage })));
const NewPurchasePage = page(() => import('./pages/standalone/SupplierPurchasePages.jsx').then((module) => ({ default: module.NewPurchasePage })));
const PurchaseDetailsPage = page(() => import('./pages/standalone/SupplierPurchasePages.jsx').then((module) => ({ default: module.PurchaseDetailsPage })));
const ReceiptsPage = page(() => import('./pages/standalone/ReceiptsPage.jsx'));
const ReceiptDetailsPage = page(() => import('./pages/standalone/ReceiptDetailsPage.jsx'));
const ReceiptPreviewPage = page(() => import('./pages/standalone/ReceiptPreviewPage.jsx'));
const ReceiptSettingsPage = page(() => import('./pages/standalone/ReceiptSettingsPage.jsx'));
const HardwareDevicesPage = page(() => import('./pages/standalone/HardwareDevicesPage.jsx'));
const StaffPage = page(() => import('./pages/standalone/StaffPage.jsx'));
const AddStaffPage = page(() => import('./pages/standalone/AddStaffPage.jsx'));
const StaffDetailsPage = page(() => import('./pages/standalone/StaffDetailsPage.jsx'));
const RolesAndPermissionsPage = page(() => import('./pages/standalone/RolesAndPermissionsPage.jsx'));
const ActivityLogsPage = page(() => import('./pages/standalone/ActivityLogsPage.jsx'));
const BranchesPage = page(() => import('./pages/standalone/BranchesPage.jsx'));
const AddBranchPage = page(() => import('./pages/standalone/AddBranchPage.jsx'));
const BranchDetailsPage = page(() => import('./pages/standalone/BranchDetailsPage.jsx'));
const BranchSalesPage = page(() => import('./pages/standalone/BranchSalesPage.jsx'));
const BranchInventoryPage = page(() => import('./pages/standalone/BranchInventoryPage.jsx'));

const ReportsDashboardPage = page(() => import('./pages/standalone/ReportsDashboardPage.jsx'));
const SalesReportsPage = page(() => import('./pages/standalone/SalesReportsPage.jsx'));
const RevenueReportsPage = page(() => import('./pages/standalone/RevenueReportsPage.jsx'));
const ProfitAndLossPage = page(() => import('./pages/standalone/ProfitAndLossPage.jsx'));
const BestSellingProductsPage = page(() => import('./pages/standalone/BestSellingProductsPage.jsx'));
const PaymentReportsPage = page(() => import('./pages/standalone/PaymentReportsPage.jsx'));
const CashierPerformancePage = page(() => import('./pages/standalone/CashierPerformancePage.jsx'));
const BranchPerformancePage = page(() => import('./pages/standalone/BranchPerformancePage.jsx'));
const InventoryReportsPage = page(() => import('./pages/standalone/InventoryReportsPage.jsx'));
const RefundReportsPage = page(() => import('./pages/standalone/RefundReportsPage.jsx'));
const ExpensesPage = page(() => import('./pages/standalone/ExpensesPage.jsx'));
const TransactionsPage = page(() => import('./pages/standalone/TransactionsPage.jsx'));
const TransactionDetailsPage = page(() => import('./pages/standalone/TransactionDetailsPage.jsx'));
const RefundsPage = page(() => import('./pages/standalone/RefundsPage.jsx'));
const RefundDetailsPage = page(() => import('./pages/standalone/RefundDetailsPage.jsx'));
const PaymentSettingsPage = page(() => import('./pages/standalone/PaymentSettingsPage.jsx'));
const BusinessProfilePage = page(() => import('./pages/standalone/BusinessProfilePage.jsx'));
const PersonalProfilePage = page(() => import('./pages/standalone/PersonalProfilePage.jsx'));
const GeneralSettingsPage = page(() => import('./pages/standalone/GeneralSettingsPage.jsx'));
const TaxSettingsPage = page(() => import('./pages/standalone/TaxSettingsPage.jsx'));
const DiscountSettingsPage = page(() => import('./pages/standalone/DiscountSettingsPage.jsx'));
const CurrencySettingsPage = page(() => import('./pages/standalone/CurrencySettingsPage.jsx'));
const NotificationSettingsPage = page(() => import('./pages/standalone/NotificationSettingsPage.jsx'));
const SecuritySettingsPage = page(() => import('./pages/standalone/SecuritySettingsPage.jsx'));
const SubscriptionPage = page(() => import('./pages/standalone/SubscriptionPage.jsx'));
const BillingHistoryPage = page(() => import('./pages/standalone/BillingHistoryPage.jsx'));

const Integrations = page(() => import('./pages/standalone/Integrations.jsx'));
const ConnectStore = page(() => import('./pages/standalone/ConnectStore.jsx'));
const WooCommerceIntegration = page(() => import('./pages/standalone/WooCommerceIntegration.jsx'));
const IntegrationDetails = page(() => import('./pages/standalone/IntegrationDetails.jsx'));
const SynchronizationHistory = page(() => import('./pages/standalone/SynchronizationHistory.jsx'));
const APIAndWebhooks = page(() => import('./pages/standalone/APIAndWebhooks.jsx'));
const OfflineSales = page(() => import('./pages/standalone/OfflineSales.jsx'));
const SynchronizationStatus = page(() => import('./pages/standalone/SynchronizationStatus.jsx'));
const SyncError = page(() => import('./pages/standalone/SyncError.jsx'));
const HelpCentre = page(() => import('./pages/standalone/HelpCentre.jsx'));
const Support = page(() => import('./pages/standalone/Support.jsx'));
const FAQ = page(() => import('./pages/standalone/FAQ.jsx'));
const PrivacyPolicy = page(() => import('./pages/standalone/PrivacyPolicy.jsx'));
const TermsAndConditions = page(() => import('./pages/standalone/TermsAndConditions.jsx'));
const ContactSupport = page(() => import('./pages/standalone/ContactSupport.jsx'));
const NotificationsPage = page(() => import('./pages/NotificationInbox.jsx'));
const TransactionIdRedirect = page(() => import('./pages/standalone/TransactionIdRedirect.jsx'));
const RefundIdRedirect = page(() => import('./pages/standalone/RefundIdRedirect.jsx'));
const PlatformAdminApp = page(() => import('./admin/AdminApp.jsx'));

function AppRoutes() {
  const { signIn } = useSession();
  const navigate = useNavigate();
  const handleAuth = (payload, options = {}) => {
    signIn(payload);
    navigate(options.newSignup ? '/welcome' : '/dashboard', {
      replace: true,
      ...(options.newSignup ? { state: { newSignup: true } } : {}),
    });
  };

  return (
    <Suspense fallback={<PageSkeleton />}>
    <Routes>
      <Route path="/admin/*" element={<PlatformAdminApp />} />
      <Route path="/" element={<HomeRoute />} />
      <Route element={<SignedOutBoundary />}>
        <Route path="/login" element={<Login onAuth={handleAuth} />} />
        <Route path="/register" element={<Registration onAuth={handleAuth} />} />
      </Route>
      <Route path="/welcome" element={<SignupWelcome />} />
      <Route path="/about" element={<About />} />
      <Route path="/pricing" element={<Pricing />} />
      <Route path="/contact" element={<Contact />} />
      <Route path="/verify-email" element={<EmailVerification />} />
      <Route path="/email-verification" element={<EmailVerification />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/faq" element={<FAQ />} />
      <Route path="/privacy" element={<PrivacyPolicy />} />
      <Route path="/terms" element={<TermsAndConditions />} />
      <Route path="/help" element={<HelpCentre />} />
      <Route path="/support/contact" element={<ContactSupport />} />
      <Route path="/pay/:token" element={<PublicQrPaymentPage />} />
      <Route path="/receipt/:token" element={<PublicReceiptPage />} />
      <Route path="/customer-display" element={<CustomerDisplayPage />} />

      <Route element={<SignedInBoundary />}>
        <Route path="/dashboard" element={<BusinessDashboardPage />} />
        <Route path="/pos" element={<PointOfSalePage />} />
        <Route path="/checkout" element={<CheckoutPage />} />
        <Route path="/payment" element={<PaymentPage />} />
        <Route path="/qr-payment" element={<QRPaymentPage />} />
        <Route path="/payment-confirmation" element={<PaymentConfirmationPage />} />
        <Route path="/orders" element={<OrdersDirectoryPage />} />
        <Route path="/orders/:orderId" element={<OrderDetailsPage />} />

        <Route path="/products" element={<ProductsPage />} />
        <Route path="/products/import" element={<ProductImportPage />} />
        <Route path="/products/new" element={<AddProductPage />} />
        <Route path="/products/:productId/edit" element={<EditProductPage />} />
        <Route path="/products/:productId" element={<ProductDetailsPage />} />
        <Route path="/categories" element={<CategoriesPage />} />
        <Route path="/product-variations" element={<ProductVariationsPage />} />
        <Route path="/barcodes" element={<BarcodeManagementPage />} />

        <Route path="/inventory" element={<InventoryOverviewPage />} />
        <Route path="/inventory/adjustment" element={<StockAdjustmentPage />} />
        <Route path="/inventory/history" element={<StockHistoryPage />} />
        <Route path="/inventory/low-stock" element={<LowStockPage />} />
        <Route path="/inventory/damaged" element={<DamagedProductsPage />} />
        <Route path="/inventory/returns" element={<ReturnsPage />} />
        <Route path="/inventory/transfers" element={<StockTransfersPage />} />

        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/customers/new" element={<AddCustomerPage />} />
        <Route path="/customers/:customerId/history" element={<CustomerPurchaseHistoryPage />} />
        <Route path="/customers/:customerId" element={<CustomerDetailsPage />} />

        <Route path="/suppliers" element={<SuppliersPage />} />
        <Route path="/purchases" element={<PurchasesPage />} />
        <Route path="/purchases/new" element={<NewPurchasePage />} />
        <Route path="/purchases/:purchaseId" element={<PurchaseDetailsPage />} />

        <Route path="/receipts" element={<ReceiptsPage />} />
        <Route path="/receipts/settings" element={<ReceiptSettingsPage />} />
        <Route path="/settings/devices" element={<HardwareDevicesPage />} />
        <Route path="/receipts/:receiptId/preview" element={<ReceiptPreviewPage />} />
        <Route path="/receipts/:receiptId" element={<ReceiptDetailsPage />} />

        <Route path="/staff" element={<StaffPage />} />
        <Route path="/staff/new" element={<AddStaffPage />} />
        <Route path="/staff/roles" element={<RolesAndPermissionsPage />} />
        <Route path="/staff/activity" element={<ActivityLogsPage />} />
        <Route path="/staff/:staffId" element={<StaffDetailsPage />} />

        <Route path="/branches" element={<BranchesPage />} />
        <Route path="/branches/new" element={<AddBranchPage />} />
        <Route path="/branches/:branchId/sales" element={<BranchSalesPage />} />
        <Route path="/branches/:branchId/inventory" element={<BranchInventoryPage />} />
        <Route path="/branches/:branchId" element={<BranchDetailsPage />} />

        <Route path="/reports" element={<ReportsDashboardPage />} />
        <Route path="/reports/sales" element={<SalesReportsPage />} />
        <Route path="/reports/revenue" element={<RevenueReportsPage />} />
        <Route path="/reports/profit-and-loss" element={<ProfitAndLossPage />} />
        <Route path="/reports/best-selling-products" element={<BestSellingProductsPage />} />
        <Route path="/reports/expenses" element={<ExpensesPage />} />
        <Route path="/reports/payments" element={<PaymentReportsPage />} />
        <Route path="/reports/cashier-performance" element={<CashierPerformancePage />} />
        <Route path="/reports/branch-performance" element={<BranchPerformancePage />} />
        <Route path="/reports/inventory" element={<InventoryReportsPage />} />
        <Route path="/reports/refunds" element={<RefundReportsPage />} />

        <Route path="/transactions" element={<TransactionsPage />} />
        <Route path="/transactions/details" element={<TransactionDetailsPage />} />
        <Route path="/transactions/:transactionId" element={<TransactionIdRedirect />} />
        <Route path="/refunds" element={<RefundsPage />} />
        <Route path="/refunds/details" element={<RefundDetailsPage />} />
        <Route path="/refunds/:refundId" element={<RefundIdRedirect />} />
        <Route path="/settings/payments" element={<PaymentSettingsPage />} />

        <Route path="/integrations" element={<Integrations />} />
        <Route path="/integrations/connect-store" element={<ConnectStore />} />
        <Route path="/integrations/woocommerce" element={<WooCommerceIntegration />} />
        <Route path="/integrations/synchronization-history" element={<SynchronizationHistory />} />
        <Route path="/integrations/api-webhooks" element={<APIAndWebhooks />} />
        <Route path="/integrations/:integrationId" element={<IntegrationDetails />} />
        <Route path="/offline/sales" element={<OfflineSales />} />
        <Route path="/offline/synchronization" element={<SynchronizationStatus />} />
        <Route path="/offline/sync-errors" element={<SyncError />} />

        <Route path="/settings" element={<GeneralSettingsPage />} />
        <Route path="/support" element={<Support />} />
        <Route path="/settings/business" element={<BusinessProfilePage />} />
        <Route path="/settings/profile" element={<PersonalProfilePage />} />
        <Route path="/settings/tax" element={<TaxSettingsPage />} />
        <Route path="/settings/discounts" element={<DiscountSettingsPage />} />
        <Route path="/settings/currency" element={<CurrencySettingsPage />} />
        <Route path="/settings/notifications" element={<NotificationSettingsPage />} />
        <Route path="/notifications" element={<NotificationsPage />} />
        <Route path="/settings/security" element={<SecuritySettingsPage />} />
        <Route path="/subscription" element={<SubscriptionPage />} />
        <Route path="/billing/history" element={<BillingHistoryPage />} />
      </Route>
      <Route path="*" element={<main className="solo-page"><p className="solo-kicker">404 / Not found</p><h1>This page<br /><em>isn’t here.</em></h1><a className="solo-text-link" href="/">Return to POS.IMARA →</a></main>} />
    </Routes>
    </Suspense>
  );
}

function App() {
  return (
    <BrowserRouter>
      <SessionProvider>
        <ConfirmProvider>
          <AppRoutes />
        </ConfirmProvider>
      </SessionProvider>
    </BrowserRouter>
  );
}

function HomeRoute() {
  const { status, error, retry } = useSession();
  if (status === 'loading') return <PageSkeleton />;
  if (status === 'error') return <main className="solo-page"><h1>Session unavailable</h1><p>{error}</p><button type="button" onClick={retry}>Try again</button></main>;
  return status === 'authenticated' ? <Navigate to="/dashboard" replace /> : <Landing />;
}

export default App;
