import App from '../src/ui/App';

export default function Page() {
  // 本番のシート同期はサーバー側（M0以降）。それまでは同期なしで表示する
  return <App reader={null} />;
}
