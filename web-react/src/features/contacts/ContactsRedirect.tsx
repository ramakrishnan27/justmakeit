import { Navigate, useLocation } from 'react-router-dom';

/** The contacts had their address under Campaign. A saved link still leads to them, with what it chose. */
export default function ContactsRedirect() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/contacts', search }} replace />;
}
