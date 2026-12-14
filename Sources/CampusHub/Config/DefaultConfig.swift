import Foundation

/// 大学ごとの初期設定値（湘南工科大学）。
///
/// - URL はすべて「設定」画面から上書きできます（UserDefaults に保存）。
/// - Campus Square のページは、学生のメニューと実際に開いたページで確かめた値です（2026-12-14）。
///   違っていた場合は、アプリ内ブラウザで正しいページを開き「このページを〜に設定」で置き換えてください。
/// - ここには公開情報だけを書きます。ID・パスワードは書かないでください（設定画面から入力→キーチェーン保存）。
enum DefaultConfig {
    /// 0.13.1 までの初期値（推定）。「成績」は「単位修得状況照会」のページ、「シラバス」は学生だと「実行権限エラー」だった
    static let oldGradesURL = "https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=SIW0001300-flow"
    static let oldSyllabusURL = "https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=SYW0001000-flow"
    /// 以前の初期値のままなら、確かめたページに直す（自分で決めたページは変えない）
    static func fixOldURLs(_ c: CampusSquareURLs) -> CampusSquareURLs {
        var c = c
        if c.grades == oldGradesURL { c.grades = university.campusSquare.grades }
        if c.syllabus == oldSyllabusURL { c.syllabus = university.campusSquare.syllabus }
        return c
    }

    static let university = UniversityConfig(
        universityName: "湘南工科大学",
        // 自動ログイン・アプリ内ブラウザで「大学のサイト」とみなすドメイン
        trustedDomain: "shonan-it.ac.jp",

        moodleBaseURL: "https://moodle2026.shonan-it.ac.jp",
        // 公開ログインページで確認したフォーム（2026-11-23 時点）
        moodleLogin: LoginSpec(
            username: "#username",
            password: "#password",
            submit: "#loginbtn",
            error: "#loginerrormessage"
        ),

        campusSquare: CampusSquareURLs(
            login: "https://portal.shonan-it.ac.jp/campusweb/",
            portal: "https://portal.shonan-it.ac.jp/campusweb/portal.do?page=main",
            timetable: "https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=RSW0001000-flow",     // 履修登録・登録状況照会
            cancellations: "https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=KHW0001100-flow", // 休講補講参照（2026-11-24 確認）
            grades: "https://portal.shonan-it.ac.jp/campusweb/campussquare.do?_flowId=SIW0001200-flow",        // 履修成績照会（ポータルのメニューで確認）
            syllabus: "https://syllabus.shonan-it.ac.jp/",                                                        // 大学のシラバス検索（ログイン不要）
            attendance: "https://syusseki.shonan-it.ac.jp/campusaa/"                                            // ログインページ上のリンクより
        ),
        // 公開ログインページで確認したフォーム（2026-11-23 時点）
        campusLogin: LoginSpec(
            username: "#userNameInput",
            password: "#passwordInput",
            submit: "#login-form button[type=submit]",
            error: nil
        ),
        // 大学メール（Gmail）。クライアント ID などは設定画面で入れる
        mail: MailConfig()
    )
}
