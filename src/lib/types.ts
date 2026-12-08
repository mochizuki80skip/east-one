import type { Duty, RunKind, Session } from "./constants";

export type Store = {
  id: number;
  name: string;
  display_name: string;
  phone: string;
  contact_name: string;
  capacity_am: number;
  capacity_pm: number;
  required_staff: number;
  min_nurse: number;
  min_trainer: number;
  /** 送迎の運転ができる人の最低人数（シフト）。古いデータには無い */
  min_drivers?: number;
  closed_weekdays: string;
  am_slots: string;
  pm_slots: string;
  slot_capacity: number;
  sort_order: number;
  /** 店舗の住所と位置（送迎の「近い順・遠い順」の基準）。古いデータには無い */
  address?: string;
  lat?: number | null;
  lng?: number | null;
  /** 位置を調べたときの住所（住所が変わったら調べ直す） */
  geo_address?: string;
};

export type Staff = {
  id: number;
  /** 表示名（苗字。同じ苗字の人がいれば名前の頭文字を付ける。保存のときに自動で決まる） */
  name: string;
  /** 苗字・名前（古いデータには無い。無ければ name をそのまま表示） */
  family_name?: string;
  given_name?: string;
  /** 在籍状況（在籍・休職・退職） */
  status: string;
  /** 担当者番号（担当者カードのバーコード）。サーバーが自動で振る */
  code?: string;
  /** 性別（男・女）。古いデータには無い */
  gender?: string;
  /** 雇用区分（正社員・時短社員・パート）。古いデータには無い */
  contract?: string;
  /** 勤務時間のパターン（「8:30-17:30,9:00-13:30」の形）。先頭がいつもの時間 */
  patterns?: string;
  employment: string;
  role: string;
  skills: string;
  days_per_week: number;
  available_weekdays: string;
  note: string;
  sort_order: number;
  /** 所属店舗（カンマ区切りID） */
  store_ids: string;
  /** シフト表・日々のスケジュールに出さない（本部・管轄など、担当者として選ぶだけの人） */
  no_shift?: number;
};

/** 居宅介護支援事業所（ケアマネの所属先） */
export type Office = { id: number; name: string; phone: string; fax: string; address: string; note: string };

/**
 * ケアマネジャー。所属の居宅は office_id。office は表示用の居宅名（居宅の名前を変えたら一緒に直す）。
 * phone はケアマネ個人の直通・携帯（居宅の電話は Office 側）。fax は以前のデータの名残り。
 */
export type CareManager = { id: number; office_id?: number | null; name: string; office: string; phone: string; fax: string; note: string };

export type Vehicle = {
  id: number;
  store_id: number;
  name: string;
  capacity: number;
  /** 車イスのまま乗れる台数（0 なら車イス非対応） */
  wheelchair_seats?: number;
  sort_order: number;
  active: number;
  /** 運転可能スタッフ（カンマ区切りID、空なら運転できる全員） */
  driver_ids: string;
};

export type Route = {
  id: number;
  store_id: number;
  name: string;
  vehicle_id: number | null;
  morning_time: string;
  /** 昼送車の時刻 */
  noon_time: string;
  /** 昼迎車の時刻 */
  noon_pick_time: string;
  evening_time: string;
  sort_order: number;
};

export type Client = {
  id: number;
  store_id: number;
  name: string;
  kana: string;
  care_level: string;
  gender: string;
  birth_date: string;
  age: number | null;
  care_manager_id: number | null;
  status: string;
  new_flag: string;
  start_date: string;
  route_id: number | null;
  route_order: number;
  uses_transport: number;
  needs_training: number;
  address: string;
  note: string;
  /** 車イス（車イスのまま乗車） */
  wheelchair?: number;
  /** 自宅の位置（住所録の取り込み時に住所から調べる） */
  lat?: number | null;
  lng?: number | null;
  geo_address?: string;
};

export type ClientSlot = { client_id: number; weekday: number; session: Session };

export type DailyAttendance = {
  client_id: number;
  session: Session;
  status: "present" | "absent";
  reason: string;
  extra: number;
  note: string;
};

export type DailyRunRider = {
  client_id: number;
  direction: "pickup" | "dropoff";
  seq: number;
  /** お迎え・お送りの時刻の目安（送迎テンプレートから。無くてもよい） */
  time?: string;
  /** 特記事項（TEL・カギ・歩行器など。送迎テンプレートから） */
  note?: string;
};

export type DailyRun = {
  key: string;
  run: RunKind;
  vehicle_id: number | null;
  driver_id: number | null;
  escort_id: number | null;
  depart_time: string;
  riders: DailyRunRider[];
};

export type DailyTraining = { session: Session; client_id: number; slot_time: string; staff_id: number | null };

export type DailyDuty = { session: Session; duty: Duty; staff_id: number | null };
/**
 * 整体の時間帯ごとのメモ（紙のスケジュールの「フリー」「業務」欄）。
 * free = その時間に手が空いている人、work = その時間に業務をする人（work_note に業務の内容）、
 * note = その時間に行うこと（トイレ介助など）
 */
export type DailySlotNote = { session: Session; slot_time: string; free: number[]; work: number[]; work_note: string; note: string };
export type DailyTask = { staff_id: number; task: string };

export type DailyDetail = {
  store_id: number;
  date: string;
  memo: string;
  saved: boolean;
  /** その日のシフト（店舗所属スタッフ）。保存時にシフト表へ反映する */
  shifts: { staff_id: number; code: string }[];
  attendance: DailyAttendance[];
  runs: DailyRun[];
  training: DailyTraining[];
  /** 体操の担当 */
  duties: DailyDuty[];
  /** スタッフごとの担当業務（空き時間の作業など） */
  tasks: DailyTask[];
  /** 整体の時間帯ごとのフリー・業務・備考。古いデータには無い */
  slot_notes?: DailySlotNote[];
  /** 保存の版（別の端末で保存されたかを見分ける）と最終保存日時 */
  rev?: number;
  updated_at?: string;
  /** 最後に保存した担当者 */
  saved_by?: string;
};

export type MonthlyReport = {
  id: number;
  client_id: number;
  ym: string;
  keywords: string;
  body: string;
  updated_at: string;
  /** 版（保存のたびに 1 増える）。別の端末での保存を見分けるのに使う */
  rev: number;
  /** 最後に保存した担当者 */
  saved_by?: string;
};
