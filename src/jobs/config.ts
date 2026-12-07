/**
 * 定期処理（M6）の設定：CSVを置く Drive フォルダ、通知の宛先、ページのURL。
 * 宛先を変えたら docs/SPEC.md 10章も直す。メールは送らず Gmail の下書きにする（DECISIONS.md D-41）。
 */
export const DRIVE_FOLDER = { id: '1NuFNltDwZVbfPMA6ZRlXMkRoyfbwyx4b', name: '採用KPI_CSV取り込み' };
export const PAGE_URL = 'https://claude.ai/artifact/JcBn77PMeogmFduEooQbFo';
/** 管理者（全員分の入力漏れ・週次サマリー） */
export const ADMIN_EMAIL = 'rushirouchi@infralink.co.jp';
/** CAごとの宛先（本人の分だけ）。管理者と同じアドレスのCAは管理者あての下書きにまとめる */
export const CA_EMAIL: Record<string, string> = {
  '後内': 'rushirouchi@infralink.co.jp',
  '木森': 'ykimori@infralink.co.jp',
  '金本': 'nkanemoto@infralink.co.jp',
};
