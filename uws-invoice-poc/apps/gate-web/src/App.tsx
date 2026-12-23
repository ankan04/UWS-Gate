import { Route, Routes } from "react-router";
import { Shell } from "./components/Shell";
import { BillPage } from "./pages/BillPage";
import { BillsPage } from "./pages/BillsPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { ReviewPage } from "./pages/ReviewPage";
import { ScanPage } from "./pages/ScanPage";

export function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<ScanPage />} />
        <Route path="review" element={<ReviewPage />} />
        <Route path="bills" element={<BillsPage />} />
        <Route path="bills/:id" element={<BillPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
