import React, { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { BrowserRouter, Routes, Route } from 'react-router-dom';
import Navbar from '../components/navBar';
import HomeScreen from '../screens/home/home.screen';
import BetAndFixturesScreen from '../screens/BetAndFixturesScreen/BetAndFixturesScreen';
import PredictionsScreen from '../screens/predictions/predictions';
import FixturesScreen from '../screens/fixtures/fixtures.screen';
import AccessPassesScreen from '../screens/access/AccessPassesScreen';
import PaymentRedirectScreen from '../screens/access/PaymentRedirectScreen';
import PaymentHistoryScreen from '../screens/access/PaymentHistoryScreen';
import PaymentResultScreen from '../screens/access/PaymentResultScreen';
import OfficialHistoryScreen from '../screens/official/OfficialHistoryScreen';
import AdminScreen from '../screens/admin/AdminScreen';
import ReferralLanding from '../screens/referrals/ReferralLanding';
import ReferralScreen from '../screens/referrals/ReferralScreen';
import { recordVisitorPageView } from '../services/analytics';
import AdvertisingPreferences from '../services/meta/AdvertisingPreferences';
import { useAuth } from '../services/auth/AuthProvider';

const RoutedContent: React.FC = () => {
  const location = useLocation();
  const { user, initialising } = useAuth();
  const lastTrackedPath = useRef<string>();
  const page = `${location.pathname}${location.search}`;
  useEffect(() => {
    if (initialising || lastTrackedPath.current === page) return;
    lastTrackedPath.current = page;
    void recordVisitorPageView(page, user);
  }, [page, user, initialising]);
  return (
    <>
      {!/^\/admin\/?$/i.test(location.pathname) && <Navbar />}
      <Routes>
          <Route index element={<HomeScreen />} />
          <Route path='/BetAndFixturesScreen' element={<BetAndFixturesScreen />} />
          <Route path='/predictions' element={<PredictionsScreen />} />
          <Route path='/fixtures' element={<FixturesScreen />} />
          <Route path='/access' element={<AccessPassesScreen />} />
          <Route path='/access/checkout' element={<PaymentRedirectScreen />} />
          <Route path='/access/result' element={<PaymentResultScreen />} />
          <Route path='/access/payments' element={<PaymentHistoryScreen />} />
          {/*            Public history. Needs no sign-in: it serves only published records            and a fixed daily preview, all decided server-side.          */}
          <Route path='/history' element={<OfficialHistoryScreen />} />
          <Route path='/referrals' element={<ReferralScreen />} />
          <Route path='/ref/:code' element={<ReferralLanding />} />
          {/*            Admin workflow. The server refuses every endpoint behind this route            to a non-staff user; hiding the link is only courtesy.          */}
          <Route path='/admin' element={<AdminScreen />} />
      </Routes>
      <AdvertisingPreferences />
    </>
  );
};

const RootRouter: React.FC = () => (
  <BrowserRouter>
    <RoutedContent />
  </BrowserRouter>
);

export default RootRouter;
