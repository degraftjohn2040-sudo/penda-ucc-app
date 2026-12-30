import React, { useEffect, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth';
import { AntiImpersonationNotice, BottomNav, TopBar } from './components';
import Home from './pages/Home';
import ListingDetail from './pages/ListingDetail';
import Checkout from './pages/Checkout';
import { ForgotPassword, Login, Register } from './pages/Auth';
import { BookingDetail, StudentBookings } from './pages/StudentBookings';
import { Messages, Notifications, PublicVerify } from './pages/StudentMisc';
import {
  ManagerBookings, ManagerListingEditor, ManagerListings, ManagerMessages, ManagerOverview,
  ManagerPaymentAccount, ManagerVerification,
} from './pages/ManagerPortal';
import {
  AdminAudit, AdminCases, AdminListings, AdminOverview, AdminPaymentAccounts, AdminSettings,
  AdminUsers, AdminVerification,
} from './pages/AdminPortal';
import ChiefPortal, { ChiefSecurity } from './pages/ChiefPortal';


function Footer() {
  return (
    <footer style={{ background: 'var(--navy-900)', color: '#a9c2da', padding: '26px 0', marginTop: 20 }}>
      <div className="container stack">
        <div className="row-between">
          <div>
            <strong style={{ color: '#fff' }}>PENDA</strong> · Find • Book • Stay
            <div className="small">UCC Student Hostel Finder — University of Cape Coast, Cape Coast, Ghana</div>
          </div>
          <div className="row small">
            <Link to="/verify" style={{ color: '#cfe0f2' }}>Verify a hostel</Link>
            <Link to="/" style={{ color: '#cfe0f2' }}>Find a hostel</Link>
            <Link to="/register?role=manager" style={{ color: '#cfe0f2' }}>List your hostel</Link>
          </div>
        </div>
        <div className="small" style={{ maxWidth: 820 }}>
          PENDA never collects, holds or transfers accommodation rent or deposits. Students pay the verified manager directly; PENDA collects only its own disclosed service fee. PENDA never sends payment account details by SMS, WhatsApp, phone call or email.
        </div>
      </div>
    </footer>
  );
}

export default function App() {
  const { loading } = useAuth();
  const location = useLocation();
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { setDrawer(false); }, [location.pathname]);

  if (loading) return <div className="empty" role="status">Loading PENDA…</div>;

  return (
    <div className="shell">
      <TopBar onMenu={() => setDrawer(d => !d)} />
      {drawer && (
        <div style={{ background: 'var(--navy-900)' }}>
          <div className="container drawer-links">
            <Link to="/">Find a hostel</Link>
            <Link to="/student/bookings">My bookings</Link>
            <Link to="/manager">Manager dashboard</Link>
            <Link to="/admin">Administration</Link>
            <Link to="/chief">Chief administrator</Link>
            <Link to="/verify">Verify a hostel</Link>
            <Link to="/notifications">Notifications</Link>
            <Link to="/login">Sign in</Link>
          </div>
        </div>
      )}
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/listings/:slug" element={<ListingDetail />} />
        <Route path="/checkout/:id" element={<Checkout />} />
        <Route path="/login" element={<Login />} />
        <Route path="/register" element={<Register />} />
        <Route path="/forgot-password" element={<ForgotPassword />} />
        <Route path="/verify" element={<PublicVerify />} />
        <Route path="/notifications" element={<Notifications />} />
        <Route path="/messages" element={<Messages />} />
        <Route path="/student/bookings" element={<StudentBookings />} />
        <Route path="/student/bookings/:id" element={<BookingDetail />} />
        <Route path="/manager" element={<ManagerOverview />} />
        <Route path="/manager/listings" element={<ManagerListings />} />
        <Route path="/manager/listings/:id" element={<ManagerListingEditor />} />
        <Route path="/manager/bookings" element={<ManagerBookings />} />
        <Route path="/manager/payment-account" element={<ManagerPaymentAccount />} />
        <Route path="/manager/verification" element={<ManagerVerification />} />
        <Route path="/manager/messages" element={<ManagerMessages />} />
        <Route path="/admin" element={<AdminOverview />} />
        <Route path="/admin/verification" element={<AdminVerification />} />
        <Route path="/admin/listings" element={<AdminListings />} />
        <Route path="/admin/payment-accounts" element={<AdminPaymentAccounts />} />
        <Route path="/admin/users" element={<AdminUsers />} />
        <Route path="/admin/cases" element={<AdminCases />} />
        <Route path="/admin/settings" element={<AdminSettings />} />
        <Route path="/admin/audit" element={<AdminAudit />} />
        <Route path="/chief" element={<ChiefPortal />} />
        <Route path="/chief/security" element={<ChiefSecurity />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <Footer />
      <BottomNav />
    </div>
  );
}

