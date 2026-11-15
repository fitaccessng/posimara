import { Navigate, useParams } from 'react-router-dom';

export default function TransactionIdRedirect() {
  const { transactionId } = useParams();
  return <Navigate replace to={`/transactions/details?id=${encodeURIComponent(transactionId)}`} />;
}
