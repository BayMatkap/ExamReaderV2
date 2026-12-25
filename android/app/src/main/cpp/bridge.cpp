#include <jni.h>
#include "scanner.hpp"

namespace {
std::string text(JNIEnv* env,jstring value) {
    auto bytes=env->GetStringUTFChars(value,nullptr);
    std::string result(bytes);
    env->ReleaseStringUTFChars(value,bytes);
    return result;
}
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_examreader_Engine_frame(JNIEnv* env,jobject,jobject buffer,jint width,jint height,jint stride,
                                jstring stream,jlong timestamp,jstring reference) {
    try {
        auto pixels=env->GetDirectBufferAddress(buffer);
        if(pixels && stride>=width && env->GetDirectBufferCapacity(buffer)>=jlong(height-1)*stride+width) {
            cv::Mat y(height,width,CV_8UC1,pixels,stride);
            // This worker runs one stream at a time. Changing camera or
            // buffer orientation drops any previous tracking state.
            static thread_local exam::PageTracker tracker;
            static thread_local std::string activeStream;
            auto key=text(env,stream);
            if(key!=activeStream) {
                tracker=exam::PageTracker();
                activeStream=key;
            }
            return env->NewStringUTF(tracker.update(y,double(timestamp),text(env,reference)).json().c_str());
        }
    } catch(...) {}
    return env->NewStringUTF(R"({"status":"camera","corners":[]})");
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_examreader_Engine_check(JNIEnv* env,jobject,jstring path,jstring blank,jstring output,
                                jdoubleArray rows) {
    try {
        std::vector<double> starts(env->GetArrayLength(rows));
        if(!starts.empty()) env->GetDoubleArrayRegion(rows,0,starts.size(),starts.data());
        auto result=exam::process(text(env,path),text(env,blank),text(env,output),starts);
        return env->NewStringUTF(result.json().c_str());
    } catch(...) {
        return env->NewStringUTF(R"({"status":"file","corners":[]})");
    }
}

extern "C" JNIEXPORT jstring JNICALL
Java_com_examreader_Engine_checkScanned(JNIEnv* env,jobject,jstring path,jstring blank,jstring output,
                                       jdoubleArray rows,jobjectArray otherBlanks) {
    try {
        std::vector<double> starts(env->GetArrayLength(rows));
        if(!starts.empty()) env->GetDoubleArrayRegion(rows,0,starts.size(),starts.data());
        std::vector<std::string> other;
        for(jsize i=0;i<env->GetArrayLength(otherBlanks);++i) {
            const auto item=static_cast<jstring>(env->GetObjectArrayElement(otherBlanks,i));
            other.push_back(text(env,item));
            env->DeleteLocalRef(item);
        }
        const auto result=exam::processScanned(text(env,path),text(env,blank),text(env,output),starts,other);
        return env->NewStringUTF(result.json().c_str());
    } catch(...) {
        return env->NewStringUTF(R"({"status":"file","corners":[]})");
    }
}
