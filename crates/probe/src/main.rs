//! 1단계 시험 프로그램: 모니터마다 다른 색의 창을 아이콘 뒤에 띄운다.
//! Explorer 재시작과 모니터 변경 뒤에도 유지되는지 확인하는 용도다.

#[cfg(windows)]
mod canvas;
#[cfg(windows)]
mod probe;

#[cfg(windows)]
fn main() {
    if let Err(error) = probe::run() {
        eprintln!("오류: {error}");
        println!("Enter를 누르면 창을 닫습니다.");
        let _ = std::io::stdin().read_line(&mut String::new());
        std::process::exit(1);
    }
}

#[cfg(not(windows))]
fn main() {
    eprintln!("Windows에서만 실행됩니다.");
}
