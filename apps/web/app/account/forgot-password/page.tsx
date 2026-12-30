import ForgotForm from "../ForgotForm";
import { readNotice } from "../notice";

export default function ForgotPasswordPage({ searchParams }: { searchParams: { notice?: string } }) {
  return <ForgotForm notice={readNotice(searchParams.notice)} />;
}
