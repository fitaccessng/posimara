import { Navigate, useParams } from 'react-router-dom';

export default function RefundIdRedirect() {
  const { refundId } = useParams();
  return <Navigate replace to={`/refunds/details?id=${encodeURIComponent(refundId)}`} />;
}
