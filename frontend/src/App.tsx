import { Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell.tsx";
import { Home } from "./pages/Home.tsx";
import { Checkout } from "./pages/Checkout.tsx";
import { Connect } from "./pages/Connect.tsx";
import { Rewards } from "./pages/Rewards.tsx";
import { SignIn } from "./pages/SignIn.tsx";
import { Account } from "./pages/Account.tsx";
import { Receipts } from "./pages/Receipts.tsx";
import { AdminAuthProvider } from "./context/AdminAuthContext.tsx";
import { AdminLayout } from "./components/admin/AdminLayout.tsx";
import { AdminLogin } from "./pages/admin/Login.tsx";
import { Overview } from "./pages/admin/Overview.tsx";
import { Packages } from "./pages/admin/Packages.tsx";
import { Customers } from "./pages/admin/Customers.tsx";
import { Transactions } from "./pages/admin/Transactions.tsx";
import { Network } from "./pages/admin/Network.tsx";
import { Sessions } from "./pages/admin/Sessions.tsx";
import { AdminRewards } from "./pages/admin/AdminRewards.tsx";
import { AdminSettings } from "./pages/admin/AdminSettings.tsx";
import { Audit } from "./pages/admin/Audit.tsx";

function AdminApp() {
  return (
    <AdminAuthProvider>
      <Routes>
        <Route path="login" element={<AdminLogin />} />
        <Route element={<AdminLayout />}>
          <Route index element={<Overview />} />
          <Route path="packages" element={<Packages />} />
          <Route path="customers" element={<Customers />} />
          <Route path="sessions" element={<Sessions />} />
          <Route path="transactions" element={<Transactions />} />
          <Route path="network" element={<Network />} />
          <Route path="rewards" element={<AdminRewards />} />
          <Route path="settings" element={<AdminSettings />} />
          <Route path="audit" element={<Audit />} />
        </Route>
      </Routes>
    </AdminAuthProvider>
  );
}

function CustomerApp() {
  return (
    <Shell>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/checkout/:packageId" element={<Checkout />} />
        <Route path="/connect/:purchaseId" element={<Connect />} />
        <Route path="/rewards" element={<Rewards />} />
        <Route path="/signin" element={<SignIn />} />
        <Route path="/account" element={<Account />} />
        <Route path="/account/receipts" element={<Receipts />} />
        <Route path="*" element={<Home />} />
      </Routes>
    </Shell>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/admin/*" element={<AdminApp />} />
      <Route path="/*" element={<CustomerApp />} />
    </Routes>
  );
}
